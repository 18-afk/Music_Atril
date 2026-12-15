// Registro de actividad y notificaciones internas.
import * as db from './db.js';
import { emit } from './events.js';

export async function log(ctx, action, entity, entityId, label) {
  const entry = {
    id: db.uid(),
    churchId: ctx.church.id,
    userId: ctx.user.id,
    userName: ctx.user.name,
    action,
    entity,
    entityId,
    label,
    at: db.now(),
  };
  await db.add('activity', entry);
  emit('activity', entry);
  return entry;
}

export async function recent(churchId, limit = 20) {
  const all = await db.byIndex('activity', 'churchId', churchId);
  return all.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
}

/** Notifica a todos los integrantes activos de la iglesia excepto al autor. */
export async function notifyChurch(ctx, text, { kind = 'songs', link = null } = {}) {
  const members = await db.byIndex('memberships', 'churchId', ctx.church.id);
  for (const m of members) {
    if (m.status !== 'active' || m.userId === ctx.user.id) continue;
    const u = await db.get('users', m.userId);
    if (u?.prefs?.notify?.[kind] === false) continue;
    await db.add('notifications', {
      id: db.uid(),
      userId: m.userId,
      churchId: ctx.church.id,
      text,
      link,
      kind,
      at: db.now(),
      read: false,
    });
  }
  emit('notifications');
}

export async function forUser(userId, churchId) {
  const all = await db.byIndex('notifications', 'userId', userId);
  return all.filter((n) => !churchId || n.churchId === churchId).sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function markAllRead(userId) {
  for (const n of await db.byIndex('notifications', 'userId', userId)) {
    if (!n.read) await db.put('notifications', { ...n, read: true });
  }
  emit('notifications');
}
