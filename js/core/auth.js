// Autenticación local con contraseñas derivadas por PBKDF2-SHA256 (WebCrypto).
// Las contraseñas nunca se guardan en texto plano. La recuperación sin servidor
// usa códigos de recuperación de un solo uso (se muestran una vez al registrarse).
// Con Supabase conectado, la recuperación por correo la hace Supabase Auth.

import * as db from './db.js';
import { emit } from './events.js';

const ITERATIONS = 210000;
const SESSION_DAYS = 30;
const KEY = 'ma.session';

const mem = new Map();
const storage = {
  get: (k) => (globalThis.localStorage ? localStorage.getItem(k) : mem.get(k) ?? null),
  set: (k, v) => (globalThis.localStorage ? localStorage.setItem(k, v) : mem.set(k, v)),
  del: (k) => (globalThis.localStorage ? localStorage.removeItem(k) : mem.delete(k)),
};

export class AuthError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'AuthError';
  }
}

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function derive(password, saltHex, iterations = ITERATIONS) {
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return hex(bits);
}

async function sha256(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

function randomHex(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function passwordProblems(pw) {
  const p = [];
  if (!pw || pw.length < 8) p.push('al menos 8 caracteres');
  if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(pw || '')) p.push('una letra');
  if (!/\d/.test(pw || '')) p.push('un número');
  return p;
}

function makeRecoveryCodes() {
  return Array.from({ length: 8 }, () => {
    const h = randomHex(5).toUpperCase();
    return `${h.slice(0, 5)}-${h.slice(5)}`;
  });
}

export async function register({ email, password, name }) {
  email = normalizeEmail(email);
  name = String(name || '').trim();
  if (!name) throw new AuthError('Escribe tu nombre.');
  if (!validateEmail(email)) throw new AuthError('El correo no es válido.');
  const probs = passwordProblems(password);
  if (probs.length) throw new AuthError(`La contraseña necesita ${probs.join(', ')}.`);
  if (await db.oneByIndex('users', 'email', email)) throw new AuthError('Ya existe una cuenta con ese correo.');

  const user = {
    id: db.uid(),
    email,
    name,
    photo: null,
    instruments: [],
    prefs: { theme: 'dark', notation: 'american', accidentals: 'auto', notify: { songs: true, schedule: true } },
    createdAt: db.now(),
  };
  const salt = randomHex(16);
  const codes = makeRecoveryCodes();
  const cred = {
    userId: user.id,
    salt,
    iterations: ITERATIONS,
    hash: await derive(password, salt),
    recovery: await Promise.all(codes.map(sha256)),
  };
  await db.atomic(['users', 'credentials'], (t) => {
    t.add('users', user);
    t.add('credentials', cred);
  });
  const session = await startSession(user.id);
  return { user, session, recoveryCodes: codes };
}

const failures = new Map();

export async function login({ email, password }) {
  email = normalizeEmail(email);
  const f = failures.get(email);
  if (f && f.count >= 5 && Date.now() - f.at < 30000) {
    throw new AuthError('Demasiados intentos. Espera 30 segundos.');
  }
  const user = await db.oneByIndex('users', 'email', email);
  const cred = user && (await db.get('credentials', user.id));
  const ok = cred && safeEqual(await derive(password || '', cred.salt, cred.iterations), cred.hash);
  if (!ok) {
    failures.set(email, { count: (f?.count || 0) + 1, at: Date.now() });
    throw new AuthError('Correo o contraseña incorrectos.');
  }
  failures.delete(email);
  const session = await startSession(user.id);
  return { user, session };
}

async function startSession(userId) {
  const session = {
    id: randomHex(24),
    userId,
    createdAt: db.now(),
    expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString(),
  };
  await db.add('sessions', session);
  storage.set(KEY, session.id);
  emit('auth');
  return session;
}

export async function currentUser() {
  const sid = storage.get(KEY);
  if (!sid) return null;
  const s = await db.get('sessions', sid);
  if (!s || s.expiresAt < db.now()) {
    storage.del(KEY);
    return null;
  }
  return (await db.get('users', s.userId)) || null;
}

export async function logout() {
  const sid = storage.get(KEY);
  if (sid) await db.del('sessions', sid);
  storage.del(KEY);
  emit('auth');
}

export async function resetPassword({ email, code, newPassword }) {
  email = normalizeEmail(email);
  const user = await db.oneByIndex('users', 'email', email);
  const cred = user && (await db.get('credentials', user.id));
  const codeHash = await sha256(String(code || '').trim().toUpperCase());
  const idx = cred ? cred.recovery.indexOf(codeHash) : -1;
  if (idx < 0) throw new AuthError('Código de recuperación no válido.');
  const probs = passwordProblems(newPassword);
  if (probs.length) throw new AuthError(`La contraseña necesita ${probs.join(', ')}.`);
  cred.salt = randomHex(16);
  cred.iterations = ITERATIONS;
  cred.hash = await derive(newPassword, cred.salt);
  cred.recovery.splice(idx, 1); // un solo uso
  await db.put('credentials', cred);
  // Cierra todas las sesiones abiertas de esa cuenta.
  for (const s of await db.byIndex('sessions', 'userId', user.id)) await db.del('sessions', s.id);
  return { remainingCodes: cred.recovery.length };
}

export async function changePassword(userId, { current, next }) {
  const cred = await db.get('credentials', userId);
  if (!cred || !safeEqual(await derive(current || '', cred.salt, cred.iterations), cred.hash)) {
    throw new AuthError('La contraseña actual no es correcta.');
  }
  const probs = passwordProblems(next);
  if (probs.length) throw new AuthError(`La contraseña necesita ${probs.join(', ')}.`);
  cred.salt = randomHex(16);
  cred.hash = await derive(next, cred.salt);
  await db.put('credentials', cred);
}

export async function newRecoveryCodes(userId) {
  const cred = await db.get('credentials', userId);
  const codes = makeRecoveryCodes();
  cred.recovery = await Promise.all(codes.map(sha256));
  await db.put('credentials', cred);
  return codes;
}

export async function updateProfile(userId, patch) {
  const user = await db.get('users', userId);
  if (!user) throw new AuthError('Usuario no encontrado.');
  if ('name' in patch) {
    const n = String(patch.name || '').trim();
    if (!n) throw new AuthError('El nombre no puede quedar vacío.');
    user.name = n.slice(0, 80);
  }
  if ('photo' in patch) user.photo = patch.photo;
  if ('instruments' in patch) user.instruments = [...new Set((patch.instruments || []).map(String))].slice(0, 20);
  if ('prefs' in patch) user.prefs = { ...user.prefs, ...patch.prefs };
  await db.put('users', user);
  emit('profile', user);
  return user;
}
