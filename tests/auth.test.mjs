import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fresh } from './helpers.mjs';
import * as auth from '../js/core/auth.js';
import * as db from '../js/core/db.js';

beforeEach(fresh);

test('registro guarda hash PBKDF2, nunca la contraseña', async () => {
  const { user, recoveryCodes } = await auth.register({ email: ' Ana@Mail.com ', password: 'secreta123', name: 'Ana' });
  assert.equal(user.email, 'ana@mail.com');
  assert.equal(recoveryCodes.length, 8);
  const cred = await db.get('credentials', user.id);
  assert.match(cred.hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(cred).includes('secreta123'));
  assert.equal((await auth.currentUser()).id, user.id);
});

test('rechaza correos duplicados, inválidos y contraseñas débiles', async () => {
  await auth.register({ email: 'a@b.com', password: 'clave1234', name: 'A' });
  await assert.rejects(auth.register({ email: 'A@B.com', password: 'clave1234', name: 'B' }), /Ya existe/);
  await assert.rejects(auth.register({ email: 'nope', password: 'clave1234', name: 'B' }), /correo/);
  await assert.rejects(auth.register({ email: 'c@d.com', password: 'corta', name: 'B' }), /8 caracteres/);
  await assert.rejects(auth.register({ email: 'c@d.com', password: 'sinnumeros', name: 'B' }), /número/);
});

test('inicio y cierre de sesión', async () => {
  await auth.register({ email: 'a@b.com', password: 'clave1234', name: 'A' });
  await auth.logout();
  assert.equal(await auth.currentUser(), null);
  await assert.rejects(auth.login({ email: 'a@b.com', password: 'otra12345' }), /incorrectos/);
  const { user } = await auth.login({ email: 'A@b.com', password: 'clave1234' });
  assert.equal((await auth.currentUser()).id, user.id);
});

test('bloqueo temporal tras 5 intentos fallidos', async () => {
  await auth.register({ email: 'x@y.com', password: 'clave1234', name: 'X' });
  for (let i = 0; i < 5; i++) await assert.rejects(auth.login({ email: 'x@y.com', password: 'mala1234' }));
  await assert.rejects(auth.login({ email: 'x@y.com', password: 'clave1234' }), /Demasiados intentos/);
});

test('recuperación con código de un solo uso', async () => {
  const { recoveryCodes } = await auth.register({ email: 'r@r.com', password: 'clave1234', name: 'R' });
  const r = await auth.resetPassword({ email: 'r@r.com', code: recoveryCodes[0].toLowerCase(), newPassword: 'nueva9876' });
  assert.equal(r.remainingCodes, 7);
  assert.equal(await auth.currentUser(), null, 'cierra las sesiones abiertas');
  await auth.login({ email: 'r@r.com', password: 'nueva9876' });
  await assert.rejects(auth.resetPassword({ email: 'r@r.com', code: recoveryCodes[0], newPassword: 'otra55555' }), /no válido/);
});

test('cambiar contraseña y actualizar perfil', async () => {
  const { user } = await auth.register({ email: 'p@p.com', password: 'clave1234', name: 'P' });
  await assert.rejects(auth.changePassword(user.id, { current: 'mal', next: 'nueva1234' }), /actual/);
  await auth.changePassword(user.id, { current: 'clave1234', next: 'nueva1234' });
  await auth.login({ email: 'p@p.com', password: 'nueva1234' });
  const u = await auth.updateProfile(user.id, { name: ' Pedro ', instruments: ['Bajo', 'Bajo', 'Voz'], prefs: { theme: 'light' } });
  assert.equal(u.name, 'Pedro');
  assert.deepEqual(u.instruments, ['Bajo', 'Voz']);
  assert.equal(u.prefs.theme, 'light');
  assert.equal(u.prefs.notation, 'american');
});
