// Persistencia de anotaciones del atril.
// Una fila por (documento, página, capa, dueño). Capa "personal": solo la ve y
// edita su autor. Capa "compartida": la ve todo el que puede abrir el atril y la
// edita quien tenga permiso de Editar en Music Stand (director, líder…).
// Cada fila guarda dirty=true hasta que la sincronización con el servidor la suba.

import * as db from '../core/db.js';
import { emit } from '../core/events.js';
import { LEVEL, assertCan, can } from '../core/permissions.js';
import { getDoc, StandError } from './docs.js';

const MAX_ITEMS = 5000;
const MAX_POINTS = 20000;

export const rowId = (docId, pageId, scope, userId) => `${docId}|${pageId}|${scope}|${scope === 'shared' ? '*' : userId}`;

export function canEditShared(ctx) {
  return can(ctx.membership, ctx.church, 'stand', LEVEL.edit);
}

function cleanItems(items) {
  if (!Array.isArray(items)) throw new StandError('Anotaciones no válidas.');
  if (items.length > MAX_ITEMS) throw new StandError('Demasiadas anotaciones en esta página.');
  const color = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#e5484d');
  const num = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
  return items.map((it) => {
    if (it.type === 'text') {
      return { id: String(it.id), type: 'text', x: num(it.x, -1, 3), y: num(it.y, -1, 5), text: String(it.text || '').slice(0, 2000), color: color(it.color), size: num(it.size, 0.005, 0.2) };
    }
    if (it.type === 'pen' || it.type === 'highlighter') {
      if (!Array.isArray(it.points) || !it.points.length || it.points.length > MAX_POINTS) throw new StandError('Trazo no válido.');
      return {
        id: String(it.id),
        type: it.type,
        color: color(it.color),
        width: num(it.width, 0.0005, 0.08),
        points: it.points.map((p) => [num(p[0], -1, 3), num(p[1], -1, 5), num(p[2] ?? 0.5, 0, 1)]),
      };
    }
    throw new StandError('Tipo de anotación no válido.');
  });
}

/** Carga las anotaciones visibles para el usuario: { personal: {pageId: items}, shared: {pageId: items} }. */
export async function loadForDoc(ctx, docId) {
  await getDoc(ctx, docId); // verifica permiso e iglesia
  const rows = await db.byIndex('annotations', 'docId', docId);
  const out = { personal: {}, shared: {} };
  for (const r of rows) {
    if (r.churchId !== ctx.church.id) continue;
    if (r.scope === 'shared') out.shared[r.pageId] = r.items;
    else if (r.userId === ctx.user.id) out.personal[r.pageId] = r.items;
  }
  return out;
}

export async function savePage(ctx, docId, pageId, scope, items) {
  if (scope !== 'personal' && scope !== 'shared') throw new StandError('Capa no válida.');
  assertCan(ctx, 'stand', scope === 'shared' ? LEVEL.edit : LEVEL.view);
  await getDoc(ctx, docId);
  const id = rowId(docId, pageId, scope, ctx.user.id);
  const prev = await db.get('annotations', id);
  const clean = cleanItems(items);
  if (!clean.length && prev) {
    await db.del('annotations', id);
  } else if (clean.length) {
    await db.put('annotations', {
      id,
      docId,
      pageId: String(pageId),
      churchId: ctx.church.id,
      scope,
      userId: scope === 'shared' ? null : ctx.user.id,
      items: clean,
      updatedAt: db.now(),
      updatedBy: ctx.user.id,
      version: (prev?.version || 0) + 1,
      dirty: true,
    });
  }
  emit('annotations', { docId, pageId, scope });
}

/** Cuenta cuántas páginas tienen anotaciones visibles (para la lista de documentos). */
export async function countForDoc(ctx, docId) {
  const rows = await db.byIndex('annotations', 'docId', docId);
  return rows.filter((r) => r.churchId === ctx.church.id && (r.scope === 'shared' || r.userId === ctx.user.id)).length;
}
