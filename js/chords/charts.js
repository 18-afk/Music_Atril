// Cifrados guardados: uno por arreglo e instrumento (o general), sin duplicar la canción.
import * as db from '../core/db.js';
import { emit } from '../core/events.js';
import { LEVEL, assertCan } from '../core/permissions.js';
import { log, notifyChurch } from '../core/activity.js';
import { parseChord } from './theory.js';

export class ChartError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'ChartError';
  }
}

export const FONTS = { sans: 'Sans', serif: 'Serif', mono: 'Monoespaciada' };
export const DEFAULT_STYLE = { font: 'sans', size: 18, chordColor: '#c9a961', sectionColor: '#c9a961', columns: 1 };
const MAX_SOURCE = 60000;

const str = (v, max) => String(v ?? '').trim().slice(0, max);
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);

function cleanKey(k) {
  if (!k) return '';
  const c = parseChord(k);
  if (!c || !/^(m|)$/.test(c.suffix) || c.bass != null) throw new ChartError(`Tonalidad no válida: ${k}`);
  return c.rootName + c.suffix;
}

function cleanStyle(s = {}, base = DEFAULT_STYLE) {
  return {
    font: FONTS[s.font] ? s.font : base.font,
    size: Math.max(11, Math.min(40, Number(s.size) || base.size)),
    chordColor: hex(s.chordColor, base.chordColor),
    sectionColor: hex(s.sectionColor, base.sectionColor),
    columns: Number(s.columns) === 2 ? 2 : 1,
  };
}

/** De dónde salió el cifrado (importador): archivo original y puntos que quedaron sin revisar. */
function cleanOrigin(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    fileId: str(o.fileId, 60) || null,
    fileName: str(o.fileName, 200),
    format: str(o.format, 12),
    method: ['texto', 'ocr', 'mixto'].includes(o.method) ? o.method : 'texto',
    pending: Math.max(0, Math.min(999, Number(o.pending) || 0)),
    importedAt: db.now(),
  };
}

async function songInChurch(ctx, songId) {
  const s = await db.get('songs', songId);
  if (!s || s.churchId !== ctx.church.id) throw new ChartError('Canción no encontrada.');
  return s;
}

async function chartInChurch(ctx, id) {
  const c = await db.get('charts', id);
  if (!c || c.churchId !== ctx.church.id) throw new ChartError('Cifrado no encontrado.');
  return c;
}

export async function listForSong(ctx, songId) {
  assertCan(ctx, 'library', LEVEL.view);
  await songInChurch(ctx, songId);
  const all = await db.byIndex('charts', 'songId', songId);
  return all.sort((a, b) => (a.instrument || '').localeCompare(b.instrument || '', 'es'));
}

export async function listAll(ctx) {
  assertCan(ctx, 'library', LEVEL.view);
  return db.byIndex('charts', 'churchId', ctx.church.id);
}

export async function getChart(ctx, id) {
  assertCan(ctx, 'library', LEVEL.view);
  return chartInChurch(ctx, id);
}

export async function createChart(ctx, { songId, arrangementId, instrument = '', source = '', key = '', style = {}, origin = null }) {
  assertCan(ctx, 'library', LEVEL.edit);
  const song = await songInChurch(ctx, songId);
  const arr = await db.get('arrangements', arrangementId);
  if (!arr || arr.songId !== songId) throw new ChartError('El arreglo no pertenece a esta canción.');
  instrument = str(instrument, 40);
  const existing = (await db.byIndex('charts', 'arrangementId', arrangementId)).find((c) => (c.instrument || '').toLowerCase() === instrument.toLowerCase());
  if (existing) throw new ChartError(instrument ? `Ya hay un cifrado para ${instrument} en este arreglo.` : 'Este arreglo ya tiene un cifrado general.');
  if (String(source).length > MAX_SOURCE) throw new ChartError('El cifrado es demasiado largo.');
  const t = db.now();
  const chart = {
    id: db.uid(),
    churchId: ctx.church.id,
    songId,
    arrangementId,
    instrument,
    source: String(source),
    key: cleanKey(key || arr.key || song.originalKey),
    style: cleanStyle(style),
    origin: cleanOrigin(origin),
    version: 1,
    createdAt: t,
    createdBy: ctx.user.id,
    updatedAt: t,
    updatedBy: ctx.user.id,
  };
  await db.add('charts', chart);
  await log(ctx, 'create', 'chart', chart.id, `${song.title}${instrument ? ` — ${instrument}` : ''}`);
  emit('library');
  return chart;
}

export async function updateChart(ctx, id, patch, expectedVersion) {
  assertCan(ctx, 'library', LEVEL.edit);
  const cur = await chartInChurch(ctx, id);
  if (expectedVersion != null && cur.version !== expectedVersion) {
    const err = new ChartError('Otra persona guardó este cifrado mientras lo editabas. Copia tus cambios, recarga y vuelve a aplicarlos.');
    err.name = 'ConflictError';
    err.current = cur;
    throw err;
  }
  const next = { ...cur };
  if ('source' in patch) {
    if (String(patch.source).length > MAX_SOURCE) throw new ChartError('El cifrado es demasiado largo.');
    next.source = String(patch.source);
  }
  if ('key' in patch) next.key = cleanKey(patch.key);
  if ('style' in patch) next.style = cleanStyle(patch.style, cur.style);
  if ('instrument' in patch) {
    const inst = str(patch.instrument, 40);
    const clash = (await db.byIndex('charts', 'arrangementId', cur.arrangementId)).find(
      (c) => c.id !== id && (c.instrument || '').toLowerCase() === inst.toLowerCase()
    );
    if (clash) throw new ChartError('Ya existe un cifrado con ese instrumento en este arreglo.');
    next.instrument = inst;
  }
  next.version = cur.version + 1;
  next.updatedAt = db.now();
  next.updatedBy = ctx.user.id;
  await db.put('charts', next);
  const song = await db.get('songs', cur.songId);
  await log(ctx, 'update', 'chart', id, `${song?.title}${next.instrument ? ` — ${next.instrument}` : ''}`);
  if (('source' in patch && patch.source !== cur.source) || ('key' in patch && next.key !== cur.key)) {
    await notifyChurch(ctx, `${ctx.user.name} actualizó el cifrado de «${song?.title}»${next.instrument ? ` (${next.instrument})` : ''}.`, {
      link: `#/cancion/${cur.songId}`,
    });
  }
  emit('library');
  return next;
}

export async function deleteChart(ctx, id) {
  assertCan(ctx, 'library', LEVEL.edit);
  const c = await chartInChurch(ctx, id);
  await db.del('charts', id);
  await log(ctx, 'delete', 'chart', id, c.instrument || 'cifrado');
  emit('library');
}

/** Al borrar canciones o arreglos. */
export async function purgeCharts({ songId, arrangementId }) {
  const rows = songId ? await db.byIndex('charts', 'songId', songId) : await db.byIndex('charts', 'arrangementId', arrangementId);
  for (const r of rows) await db.del('charts', r.id);
}
