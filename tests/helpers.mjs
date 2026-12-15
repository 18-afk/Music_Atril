import 'fake-indexeddb/auto';
import { resetDB } from '../js/core/db.js';
import * as auth from '../js/core/auth.js';
import * as tenancy from '../js/core/tenancy.js';

export async function fresh() {
  await resetDB();
}

let n = 0;
export async function newUser(name = 'Usuario') {
  n++;
  const r = await auth.register({ email: `u${n}@test.com`, password: 'clave1234', name: `${name} ${n}` });
  return r.user;
}

/** Crea una iglesia con un admin y devuelve su contexto. */
export async function churchWithAdmin() {
  const user = await newUser('Admin');
  const { church, membership } = await tenancy.createChurch(user, { name: 'Iglesia Prueba' });
  return { user, church, membership };
}

/** Une a un usuario nuevo a la iglesia con un rol y devuelve su contexto. */
export async function memberWithRole(adminCtx, role) {
  const invite = await tenancy.createInvite(adminCtx, { role });
  const user = await newUser(role);
  const { church, membership } = await tenancy.joinWithCode(user, invite.code);
  return { user, church, membership };
}
