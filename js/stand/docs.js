// Documentos del atril.
// Un documento es una lista ordenada de páginas que apuntan a un PDF o imagen de
// la biblioteca, o páginas en blanco / pautadas. Reordenar, insertar o duplicar
// no copia los archivos: solo cambia la lista. Cada archivo PDF o imagen tiene
// un documento predeterminado con id "file:<fileId>" que existe aunque nadie lo
// haya organizado todavía (se guarda la primera vez que alguien lo modifica).

import * as db from '../core/db.js';
import { emit } from '../core/events.js';
import { LEVEL, assertCan } from '../core/permissions.js';
import { log } from '../core/activity.js';

export class StandError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'StandError';
  }
}

export const BLANK_SIZE = { w: 612, h: 792 }; // carta, en puntos PDF
const MAX_PAGES = 2000;

export const defaultDocId = (fileId) => `file:${fileId}`;
export const isDefaultDoc = (id) => String(id).startsWith('file:');

async function fileInChurch(ctx, fileId) {
  const f = await db.get('files', fileId);
  if (!f || f.churchId !== ctx.church.id) throw new StandError('Archivo no encontrado.');
  if (f.kind !== 'pdf' && f.kind !== 'image') throw new StandError('Solo se pueden abrir PDF o imágenes en el atril.');
  const { blob, ...meta } = f;
  return meta;
}

export function pagesForFile(file, pageCount) {
  if (file.kind === 'image') return [{ id: 'p1', src: 'image', fileId: file.id }];
  const n = Math.max(1, Math.min(MAX_PAGES, Number(pageCount) || 1));
  return Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, src: 'pdf', fileId: file.id, page: i + 1 }));
}

/**
 * Devuelve el documento predeterminado de un archivo (guardado o virtual).
 * pageCount solo se usa si todavía no se ha guardado (lo da el lector PDF).
 */
export async function docForFile(ctx, fileId, pageCount) {
  assertCan(ctx, 'stand', LEVEL.view);
  const file = await fileInChurch(ctx, fileId);
  const stored = await db.get('standDocs', defaultDocId(fileId));
  if (stored) return { ...stored, stored: true, songTitle: (await db.get('songs', stored.songId))?.title || '' };
  const song = await db.get('songs', file.songId);
  return {
    id: defaultDocId(fileId),
    churchId: ctx.church.id,
    songId: file.songId,
    fileId,
    name: file.name.replace(/\.[^.]+$/, ''),
    songTitle: song?.title || '',
    pages: pagesForFile(file, pageCount),
    version: 0,
    stored: false,
  };
}

export async function getDoc(ctx, id, pageCount) {
  assertCan(ctx, 'stand', LEVEL.view);
  const d = isDefaultDoc(id) ? await docForFile(ctx, id.slice(5), pageCount) : await db.get('standDocs', id);
  if (!d || d.churchId !== ctx.church.id) throw new StandError('Documento no encontrado.');
  if (!d.songTitle) d.songTitle = (await db.get('songs', d.songId))?.title || '';
  return { ...d, stored: d.stored ?? true };
}

/** Lista todos los documentos: los guardados y los predeterminados de cada PDF/imagen. */
export async function listDocs(ctx) {
  assertCan(ctx, 'stand', LEVEL.view);
  const stored = await db.byIndex('standDocs', 'churchId', ctx.church.id);
  const files = (await db.byIndex('files', 'churchId', ctx.church.id)).filter((f) => f.kind === 'pdf' || f.kind === 'image');
  const songs = new Map((await db.byIndex('songs', 'churchId', ctx.church.id)).map((s) => [s.id, s]));
  const have = new Set(stored.map((d) => d.id));
  const out = stored.map((d) => ({ ...d, stored: true }));
  for (const f of files) {
    if (have.has(defaultDocId(f.id))) continue;
    out.push({
      id: defaultDocId(f.id),
      churchId: ctx.church.id,
      songId: f.songId,
      fileId: f.id,
      name: f.name.replace(/\.[^.]+$/, ''),
      pages: f.kind === 'image' ? pagesForFile(f) : null, // PDF: se cuentan al abrir
      kind: f.kind,
      version: 0,
      stored: false,
      createdAt: f.createdAt,
    });
  }
  for (const d of out) {
    d.songTitle = songs.get(d.songId)?.title || '';
    d.songKey = songs.get(d.songId)?.originalKey || '';
  }
  return out.sort((a, b) => a.songTitle.localeCompare(b.songTitle, 'es') || a.name.localeCompare(b.name, 'es') || (a.createdAt < b.createdAt ? -1 : 1));
}

// ---------- Operaciones puras sobre la lista de páginas ----------

export function movePage(pages, from, to) {
  if (from < 0 || from >= pages.length || to < 0 || to >= pages.length) return pages.slice();
  const out = pages.slice();
  const [p] = out.splice(from, 1);
  out.splice(to, 0, p);
  return out;
}

export function insertBlank(pages, at, kind = 'blank', size = BLANK_SIZE) {
  if (pages.length >= MAX_PAGES) throw new StandError('El documento tiene demasiadas páginas.');
  const out = pages.slice();
  out.splice(Math.max(0, Math.min(at, out.length)), 0, { id: `b${db.uid().slice(0, 8)}`, src: kind === 'staff' ? 'staff' : 'blank', w: size.w, h: size.h });
  return out;
}

export function removePage(pages, idx) {
  if (pages.length <= 1) throw new StandError('El documento necesita al menos una página.');
  return pages.filter((_, i) => i !== idx);
}

function cleanPages(pages) {
  if (!Array.isArray(pages) || !pages.length) throw new StandError('El documento necesita al menos una página.');
  if (pages.length > MAX_PAGES) throw new StandError('El documento tiene demasiadas páginas.');
  const ids = new Set();
  return pages.map((p) => {
    if (!p || typeof p.id !== 'string' || ids.has(p.id)) throw new StandError('Página no válida.');
    ids.add(p.id);
    if (p.src === 'pdf') return { id: p.id, src: 'pdf', fileId: String(p.fileId), page: Math.max(1, Number(p.page) | 0) };
    if (p.src === 'image') return { id: p.id, src: 'image', fileId: String(p.fileId) };
    if (p.src === 'blank' || p.src === 'staff') return { id: p.id, src: p.src, w: Number(p.w) || BLANK_SIZE.w, h: Number(p.h) || BLANK_SIZE.h };
    throw new StandError('Tipo de página no válido.');
  });
}

// ---------- Escritura ----------

/** Guarda la organización de páginas (y/o el nombre). Requiere editar en Music Stand. */
export async function saveDoc(ctx, doc, patch) {
  assertCan(ctx, 'stand', LEVEL.edit);
  const current = doc.stored ? await getDoc(ctx, doc.id) : doc;
  if (doc.stored && current.version !== doc.version) {
    throw new StandError('Otra persona reorganizó este documento. Ábrelo de nuevo para ver los cambios.');
  }
  const t = db.now();
  const next = {
    id: current.id,
    churchId: ctx.church.id,
    songId: current.songId,
    fileId: current.fileId,
    name: 'name' in patch ? String(patch.name || '').trim().slice(0, 120) || current.name : current.name,
    pages: 'pages' in patch ? cleanPages(patch.pages) : current.pages,
    duplicatedFrom: current.duplicatedFrom || null,
    createdAt: current.createdAt || t,
    createdBy: current.createdBy || ctx.user.id,
    updatedAt: t,
    updatedBy: ctx.user.id,
    version: (current.version || 0) + 1,
  };
  for (const p of next.pages) if (p.fileId) await fileInChurch(ctx, p.fileId);
  await db.put('standDocs', next);
  emit('stand');
  return { ...next, stored: true };
}

/** Duplica un documento (sin copiar archivos). Copia las anotaciones compartidas y las tuyas. */
export async function duplicateDoc(ctx, doc, name) {
  assertCan(ctx, 'stand', LEVEL.edit);
  const src = doc.stored ? await getDoc(ctx, doc.id) : doc;
  const t = db.now();
  const copy = {
    id: db.uid(),
    churchId: ctx.church.id,
    songId: src.songId,
    fileId: src.fileId,
    name: String(name || `${src.name} (copia)`).trim().slice(0, 120),
    pages: cleanPages(src.pages),
    duplicatedFrom: src.id,
    createdAt: t,
    createdBy: ctx.user.id,
    updatedAt: t,
    updatedBy: ctx.user.id,
    version: 1,
  };
  const anns = (await db.byIndex('annotations', 'docId', src.id)).filter(
    (a) => a.churchId === ctx.church.id && (a.scope === 'shared' || a.userId === ctx.user.id)
  );
  await db.atomic(['standDocs', 'annotations'], (x) => {
    x.add('standDocs', copy);
    for (const a of anns) {
      const owner = a.scope === 'shared' ? '*' : a.userId;
      x.put('annotations', { ...a, id: `${copy.id}|${a.pageId}|${a.scope}|${owner}`, docId: copy.id, version: 1, updatedAt: t });
    }
  });
  await log(ctx, 'create', 'standDoc', copy.id, copy.name);
  emit('stand');
  return { ...copy, stored: true };
}

/** Elimina una copia. El documento predeterminado de un archivo se restablece en vez de borrarse. */
export async function deleteDoc(ctx, id) {
  assertCan(ctx, 'stand', LEVEL.edit);
  const d = await getDoc(ctx, id);
  const anns = await db.byIndex('annotations', 'docId', id);
  if (isDefaultDoc(id)) {
    // Restablecer: quita la organización guardada, conserva las anotaciones de páginas originales.
    await db.del('standDocs', id);
  } else {
    await db.atomic(['standDocs', 'annotations'], (x) => {
      x.del('standDocs', id);
      anns.forEach((a) => x.del('annotations', a.id));
    });
    await log(ctx, 'delete', 'standDoc', id, d.name);
  }
  emit('stand');
}

/** Al borrar archivos de la biblioteca: quita sus documentos y anotaciones. */
export async function purgeForFiles(fileIds) {
  const ids = new Set(fileIds);
  if (!ids.size) return;
  const docs = (await db.getAll('standDocs')).filter((d) => ids.has(d.fileId) || d.pages.some((p) => p.fileId && ids.has(p.fileId)));
  const removed = new Set([...ids].map(defaultDocId));
  const updated = [];
  for (const d of docs) {
    const keep = d.pages.filter((p) => !p.fileId || !ids.has(p.fileId));
    if (ids.has(d.fileId) || !keep.length) removed.add(d.id);
    else updated.push({ ...d, pages: keep, version: d.version + 1 });
  }
  const anns = [];
  for (const id of removed) anns.push(...(await db.byIndex('annotations', 'docId', id)));
  await db.atomic(['standDocs', 'annotations'], (x) => {
    for (const id of removed) x.del('standDocs', id);
    for (const d of updated) x.put('standDocs', d);
    for (const a of anns) x.del('annotations', a.id);
  });
  emit('stand');
}
