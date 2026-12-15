// Multi-iglesia (multi-tenant): iglesias, membresías e invitaciones.
// Todos los datos de negocio llevan churchId y se consultan siempre con el
// contexto { user, church, membership } de la iglesia activa.

import * as db from './db.js';
import { emit } from './events.js';
import { LEVEL, ROLES, assertCan, sanitizeMatrix, PermissionError } from './permissions.js';
import { log } from './activity.js';

const KEY = 'ma.church';
const mem = new Map();
const storage = {
  get: (k) => (globalThis.localStorage ? localStorage.getItem(k) : mem.get(k) ?? null),
  set: (k, v) => (globalThis.localStorage ? localStorage.setItem(k, v) : mem.set(k, v)),
};

export class TenancyError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'TenancyError';
  }
}

export async function createChurch(user, { name, city = '' }) {
  name = String(name || '').trim();
  if (name.length < 2) throw new TenancyError('Escribe el nombre de la iglesia o ministerio.');
  const church = {
    id: db.uid(),
    name: name.slice(0, 120),
    city: String(city).trim().slice(0, 120),
    createdBy: user.id,
    createdAt: db.now(),
    permissions: {},
    categories: ['Adoración', 'Alabanza', 'Congregacional', 'Especial', 'Navidad', 'Santa Cena'],
  };
  const membership = {
    id: db.uid(),
    churchId: church.id,
    userId: user.id,
    roles: ['admin'],
    instruments: user.instruments || [],
    status: 'active',
    joinedAt: db.now(),
  };
  await db.atomic(['churches', 'memberships'], (t) => {
    t.add('churches', church);
    t.add('memberships', membership);
  });
  storage.set(KEY, church.id);
  await log({ user, church }, 'create', 'church', church.id, church.name);
  emit('churches');
  return { church, membership };
}

export async function myChurches(userId) {
  const ms = await db.byIndex('memberships', 'userId', userId);
  const out = [];
  for (const m of ms) {
    if (m.status !== 'active') continue;
    const church = await db.get('churches', m.churchId);
    if (church) out.push({ church, membership: m });
  }
  return out.sort((a, b) => a.church.name.localeCompare(b.church.name));
}

/** Devuelve el contexto de la iglesia activa, o null si el usuario no pertenece a ninguna. */
export async function context(user) {
  const list = await myChurches(user.id);
  if (!list.length) return null;
  const wanted = storage.get(KEY);
  const pick = list.find((x) => x.church.id === wanted) || list[0];
  storage.set(KEY, pick.church.id);
  return { user, church: pick.church, membership: pick.membership };
}

export function switchChurch(churchId) {
  storage.set(KEY, churchId);
  emit('churches');
}

export async function updateChurch(ctx, patch) {
  assertCan(ctx, 'settings', LEVEL.manage);
  const church = await db.get('churches', ctx.church.id);
  if ('name' in patch) {
    const n = String(patch.name || '').trim();
    if (n.length < 2) throw new TenancyError('El nombre es demasiado corto.');
    church.name = n.slice(0, 120);
  }
  if ('city' in patch) church.city = String(patch.city || '').trim().slice(0, 120);
  if ('categories' in patch) {
    church.categories = [...new Set(patch.categories.map((c) => String(c).trim()).filter(Boolean))].slice(0, 50);
  }
  if ('permissions' in patch) church.permissions = sanitizeMatrix(patch.permissions);
  await db.put('churches', church);
  ctx.church = church;
  await log(ctx, 'update', 'church', church.id, church.name);
  emit('churches');
  return church;
}

// ---------- Invitaciones ----------

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const s = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export async function createInvite(ctx, { role = 'musico', uses = 10, days = 14 } = {}) {
  assertCan(ctx, 'teams', LEVEL.edit);
  if (!ROLES[role]) throw new TenancyError('Rol no válido.');
  if (role === 'admin' && !ctx.membership.roles.includes('admin')) {
    throw new PermissionError('settings', LEVEL.manage);
  }
  const invite = {
    code: makeCode(),
    churchId: ctx.church.id,
    churchName: ctx.church.name,
    role,
    usesLeft: Math.max(1, Math.min(500, Number(uses) || 1)),
    createdBy: ctx.user.id,
    createdAt: db.now(),
    expiresAt: new Date(Date.now() + Math.max(1, Math.min(90, Number(days) || 14)) * 864e5).toISOString(),
  };
  await db.add('invites', invite);
  await log(ctx, 'create', 'invite', invite.code, `${ROLES[role].name}`);
  return invite;
}

export async function listInvites(ctx) {
  assertCan(ctx, 'teams', LEVEL.edit);
  const all = await db.byIndex('invites', 'churchId', ctx.church.id);
  return all.filter((i) => i.usesLeft > 0 && i.expiresAt > db.now());
}

export async function revokeInvite(ctx, code) {
  assertCan(ctx, 'teams', LEVEL.edit);
  const inv = await db.get('invites', code);
  if (!inv || inv.churchId !== ctx.church.id) throw new TenancyError('Invitación no encontrada.');
  await db.del('invites', code);
}

export async function joinWithCode(user, code) {
  code = String(code || '').trim().toUpperCase();
  const inv = await db.get('invites', code);
  if (!inv || inv.usesLeft < 1 || inv.expiresAt < db.now()) throw new TenancyError('El código no es válido o ya venció.');
  const existing = await db.oneByIndex('memberships', 'church_user', [inv.churchId, user.id]);
  if (existing && existing.status === 'active') throw new TenancyError('Ya perteneces a esa iglesia.');
  const membership = existing
    ? { ...existing, status: 'active', roles: [inv.role] }
    : {
        id: db.uid(),
        churchId: inv.churchId,
        userId: user.id,
        roles: [inv.role],
        instruments: user.instruments || [],
        status: 'active',
        joinedAt: db.now(),
      };
  await db.atomic(['memberships', 'invites'], (t) => {
    t.put('memberships', membership);
    t.put('invites', { ...inv, usesLeft: inv.usesLeft - 1 });
  });
  const church = await db.get('churches', inv.churchId);
  storage.set(KEY, church.id);
  await log({ user, church }, 'join', 'member', membership.id, user.name);
  emit('churches');
  return { church, membership };
}

// ---------- Integrantes ----------

export async function listMembers(ctx) {
  assertCan(ctx, 'teams', LEVEL.view);
  const ms = await db.byIndex('memberships', 'churchId', ctx.church.id);
  const out = [];
  for (const m of ms) {
    if (m.status !== 'active') continue;
    const u = await db.get('users', m.userId);
    if (u) out.push({ membership: m, user: { id: u.id, name: u.name, email: u.email, photo: u.photo } });
  }
  return out.sort((a, b) => a.user.name.localeCompare(b.user.name));
}

async function activeAdmins(churchId) {
  const ms = await db.byIndex('memberships', 'churchId', churchId);
  return ms.filter((m) => m.status === 'active' && m.roles.includes('admin'));
}

export async function updateMember(ctx, membershipId, patch) {
  const m = await db.get('memberships', membershipId);
  if (!m || m.churchId !== ctx.church.id) throw new TenancyError('Integrante no encontrado.');
  const self = m.userId === ctx.user.id;
  if ('roles' in patch) {
    assertCan(ctx, 'teams', LEVEL.manage);
    const roles = [...new Set(patch.roles)].filter((r) => ROLES[r]);
    if (!roles.length) throw new TenancyError('Asigna al menos un rol.');
    if (roles.includes('admin') !== m.roles.includes('admin') && !ctx.membership.roles.includes('admin')) {
      throw new PermissionError('settings', LEVEL.manage);
    }
    if (m.roles.includes('admin') && !roles.includes('admin') && (await activeAdmins(ctx.church.id)).length < 2) {
      throw new TenancyError('La iglesia debe tener al menos un administrador.');
    }
    m.roles = roles;
  }
  if ('instruments' in patch) {
    if (!self) assertCan(ctx, 'teams', LEVEL.edit);
    m.instruments = [...new Set(patch.instruments.map(String))].slice(0, 20);
  }
  await db.put('memberships', m);
  if (self) ctx.membership = m;
  await log(ctx, 'update', 'member', m.id, (await db.get('users', m.userId))?.name || '');
  emit('members');
  return m;
}

export async function removeMember(ctx, membershipId) {
  const m = await db.get('memberships', membershipId);
  if (!m || m.churchId !== ctx.church.id) throw new TenancyError('Integrante no encontrado.');
  if (m.userId !== ctx.user.id) assertCan(ctx, 'teams', LEVEL.manage);
  if (m.roles.includes('admin') && (await activeAdmins(ctx.church.id)).length < 2) {
    throw new TenancyError('La iglesia debe tener al menos un administrador.');
  }
  await db.put('memberships', { ...m, status: 'removed', removedAt: db.now() });
  await log(ctx, 'remove', 'member', m.id, (await db.get('users', m.userId))?.name || '');
  emit('members');
  emit('churches');
}
