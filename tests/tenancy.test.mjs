import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, churchWithAdmin, memberWithRole, newUser } from './helpers.mjs';
import * as tenancy from '../js/core/tenancy.js';
import { can, levelFor, LEVEL, matrixFor } from '../js/core/permissions.js';
import * as activity from '../js/core/activity.js';

beforeEach(fresh);

test('crear iglesia deja al creador como administrador', async () => {
  const ctx = await churchWithAdmin();
  assert.deepEqual(ctx.membership.roles, ['admin']);
  const list = await tenancy.myChurches(ctx.user.id);
  assert.equal(list.length, 1);
  assert.ok(can(ctx.membership, ctx.church, 'settings', LEVEL.manage));
});

test('invitación por código con rol y usos limitados', async () => {
  const admin = await churchWithAdmin();
  const inv = await tenancy.createInvite(admin, { role: 'vocalista', uses: 1 });
  assert.match(inv.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const u = await newUser();
  const { membership } = await tenancy.joinWithCode(u, inv.code.toLowerCase());
  assert.deepEqual(membership.roles, ['vocalista']);
  await assert.rejects(tenancy.joinWithCode(await newUser(), inv.code), /no es válido/);
});

test('un músico no puede invitar ni cambiar roles', async () => {
  const admin = await churchWithAdmin();
  const musico = await memberWithRole(admin, 'musico');
  await assert.rejects(tenancy.createInvite(musico, { role: 'musico' }), /permiso/);
  await assert.rejects(tenancy.updateMember(musico, musico.membership.id, { roles: ['admin'] }), /permiso/);
});

test('un líder invita pero no puede crear administradores', async () => {
  const admin = await churchWithAdmin();
  const lider = await memberWithRole(admin, 'lider');
  await tenancy.createInvite(lider, { role: 'musico' });
  await assert.rejects(tenancy.createInvite(lider, { role: 'admin' }), /permiso/);
});

test('no se puede quitar al último administrador', async () => {
  const admin = await churchWithAdmin();
  await assert.rejects(tenancy.updateMember(admin, admin.membership.id, { roles: ['musico'] }), /al menos un administrador/);
  await assert.rejects(tenancy.removeMember(admin, admin.membership.id), /al menos un administrador/);
  const other = await memberWithRole(admin, 'musico');
  await tenancy.updateMember(admin, other.membership.id, { roles: ['admin', 'musico'] });
  await tenancy.updateMember(admin, admin.membership.id, { roles: ['musico'] });
});

test('varios roles suman permisos (máximo por módulo)', async () => {
  const church = { permissions: {} };
  const m = { status: 'active', roles: ['musico', 'audio'] };
  assert.equal(levelFor(m, church, 'production'), LEVEL.edit);
  assert.equal(levelFor(m, church, 'library'), LEVEL.view);
  assert.equal(levelFor({ ...m, status: 'removed' }, church, 'library'), LEVEL.none);
});

test('permisos configurables por iglesia; el admin conserva configuración', async () => {
  const admin = await churchWithAdmin();
  const musico = await memberWithRole(admin, 'musico');
  const mx = matrixFor(admin.church);
  mx.musico.library = 2;
  mx.admin.settings = 0;
  await tenancy.updateChurch(admin, { permissions: mx });
  assert.ok(can(musico.membership, admin.church, 'library', LEVEL.edit));
  assert.equal(matrixFor(admin.church).admin.settings, LEVEL.manage);
  await assert.rejects(tenancy.updateChurch(musico, { name: 'X' }), /permiso/);
});

test('un usuario puede pertenecer a varias iglesias', async () => {
  const a = await churchWithAdmin();
  const b = await churchWithAdmin();
  const inv = await tenancy.createInvite(b, { role: 'musico' });
  await tenancy.joinWithCode(a.user, inv.code);
  const list = await tenancy.myChurches(a.user.id);
  assert.equal(list.length, 2);
  tenancy.switchChurch(a.church.id);
  assert.equal((await tenancy.context(a.user)).church.id, a.church.id);
  tenancy.switchChurch(b.church.id);
  const ctx = await tenancy.context(a.user);
  assert.deepEqual(ctx.membership.roles, ['musico']);
});

test('registro de actividad por iglesia', async () => {
  const admin = await churchWithAdmin();
  await memberWithRole(admin, 'musico');
  const act = await activity.recent(admin.church.id);
  assert.ok(act.some((x) => x.action === 'join'));
  assert.ok(act.every((x) => x.churchId === admin.church.id));
});
