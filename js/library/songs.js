// Biblioteca musical: canciones, arreglos y archivos adjuntos.
// Una canción guarda los datos que no cambian (título, autores, letra base).
// Cada arreglo guarda su propia tonalidad, BPM, compás, estructura, notas y
// archivos, sin duplicar la canción.

import * as db from '../core/db.js';
import { emit } from '../core/events.js';
import { LEVEL, assertCan } from '../core/permissions.js';
import { log, notifyChurch } from '../core/activity.js';
import { validateFile } from './files.js';
import { purgeForFiles } from '../stand/docs.js';
import { purgeCharts } from '../chords/charts.js';
import { purgeRehearsals, purgePeaks } from '../rehearsal/setups.js';

export class LibraryError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'LibraryError';
  }
}

export class ConflictError extends LibraryError {
  constructor(current) {
    super('Otra persona modificó esta canción mientras la editabas. Revisa los cambios y vuelve a guardar.');
    this.name = 'ConflictError';
    this.current = current;
  }
}

export const KEYS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
export const ALL_KEYS = [...KEYS, ...KEYS.map((k) => k + 'm')];
export const TIME_SIGS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '9/8', '12/8'];
export const SECTION_TYPES = ['Intro', 'Verso', 'Pre-coro', 'Coro', 'Puente', 'Interludio', 'Instrumental', 'Tag', 'Final'];

export function normalizeKey(k) {
  if (k == null || k === '') return '';
  const s = String(k).trim().replace('♯', '#').replace('♭', 'b');
  const m = s.match(/^([A-Ga-g])([#b]?)(m|min|-)?$/);
  if (!m) throw new LibraryError(`Tonalidad no válida: ${k}`);
  const out = m[1].toUpperCase() + m[2] + (m[3] ? 'm' : '');
  if (!ALL_KEYS.includes(out)) throw new LibraryError(`Tonalidad no válida: ${k}`);
  return out;
}

function cleanBpm(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 20 || n > 320) throw new LibraryError('El BPM debe estar entre 20 y 320.');
  return Math.round(n * 10) / 10;
}

function cleanTimeSig(v) {
  if (v == null) return '4/4';
  if (v === '') return ''; // sin indicar (por ejemplo, un cifrado importado que no lo dice)
  const s = String(v).trim();
  if (!/^\d{1,2}\/(2|4|8|16)$/.test(s)) throw new LibraryError('Compás no válido (ejemplo: 4/4, 6/8).');
  return s;
}

function cleanDuration(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Math.max(0, Math.round(v));
  const m = String(v).trim().match(/^(\d{1,3}):([0-5]\d)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return Math.round(n);
  throw new LibraryError('Duración no válida (usa mm:ss).');
}

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const tags = (v) =>
  [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map((t) => str(t, 40).toLowerCase()).filter(Boolean))].slice(0, 30);

function cleanSong(data, base = {}) {
  const s = { ...base };
  const set = (k, fn) => {
    if (k in data) s[k] = fn(data[k]);
  };
  set('title', (v) => str(v));
  set('author', (v) => str(v));
  set('composer', (v) => str(v));
  set('artist', (v) => str(v));
  set('album', (v) => str(v));
  set('durationSec', cleanDuration);
  set('originalKey', normalizeKey);
  set('bpm', cleanBpm);
  set('timeSig', cleanTimeSig);
  set('category', (v) => str(v, 60));
  set('tags', tags);
  set('description', (v) => str(v, 4000));
  set('lyrics', (v) => String(v ?? '').slice(0, 50000));
  set('directorNotes', (v) => str(v, 4000));
  set('ccli', (v) => str(v, 40));
  if (!s.title) throw new LibraryError('La canción necesita un nombre.');
  return s;
}

function cleanArrangement(data, base = {}) {
  const a = { ...base };
  if ('name' in data) a.name = str(data.name, 80);
  if ('key' in data) a.key = normalizeKey(data.key);
  if ('bpm' in data) a.bpm = cleanBpm(data.bpm);
  if ('timeSig' in data) a.timeSig = cleanTimeSig(data.timeSig);
  if ('structure' in data) a.structure = (data.structure || []).map((x) => str(x, 40)).filter(Boolean).slice(0, 60);
  if ('notes' in data) a.notes = str(data.notes, 4000);
  if (!a.name) throw new LibraryError('El arreglo necesita un nombre.');
  return a;
}

function inChurch(ctx, row, notFound = 'Canción no encontrada.') {
  if (!row || row.churchId !== ctx.church.id) throw new LibraryError(notFound);
  return row;
}

// ---------- Canciones ----------

export async function createSong(ctx, data) {
  assertCan(ctx, 'library', LEVEL.edit);
  const t = db.now();
  const song = cleanSong(
    { timeSig: '4/4', tags: [], ...data },
    {
      id: db.uid(),
      churchId: ctx.church.id,
      createdAt: t,
      createdBy: ctx.user.id,
      updatedAt: t,
      updatedBy: ctx.user.id,
      version: 1,
      author: '', composer: '', artist: '', album: '', durationSec: null, originalKey: '', bpm: null,
      category: '', description: '', lyrics: '', directorNotes: '', ccli: '',
    }
  );
  const arr = {
    id: db.uid(),
    songId: song.id,
    churchId: ctx.church.id,
    name: 'Original',
    key: song.originalKey,
    bpm: song.bpm,
    timeSig: song.timeSig,
    structure: [],
    notes: '',
    createdAt: t,
    updatedAt: t,
    version: 1,
  };
  await db.atomic(['songs', 'arrangements'], (x) => {
    x.add('songs', song);
    x.add('arrangements', arr);
  });
  await log(ctx, 'create', 'song', song.id, song.title);
  await notifyChurch(ctx, `${ctx.user.name} agregó «${song.title}» a la biblioteca.`, { link: `#/cancion/${song.id}` });
  emit('library');
  return song;
}

export async function getSong(ctx, id) {
  assertCan(ctx, 'library', LEVEL.view);
  const song = inChurch(ctx, await db.get('songs', id));
  const arrangements = (await db.byIndex('arrangements', 'songId', id)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const files = (await db.byIndex('files', 'songId', id)).map(({ blob, ...meta }) => meta);
  return { song, arrangements, files };
}

export async function updateSong(ctx, id, patch, expectedVersion) {
  assertCan(ctx, 'library', LEVEL.edit);
  const current = inChurch(ctx, await db.get('songs', id));
  if (expectedVersion != null && current.version !== expectedVersion) throw new ConflictError(current);
  const keyChanged = 'originalKey' in patch && normalizeKey(patch.originalKey) !== current.originalKey;
  const song = cleanSong(patch, current);
  song.version = current.version + 1;
  song.updatedAt = db.now();
  song.updatedBy = ctx.user.id;
  await db.put('songs', song);
  await log(ctx, 'update', 'song', id, song.title);
  await notifyChurch(
    ctx,
    keyChanged
      ? `${ctx.user.name} cambió la tonalidad de «${song.title}» a ${song.originalKey}.`
      : `${ctx.user.name} modificó «${song.title}».`,
    { link: `#/cancion/${id}` }
  );
  emit('library');
  return song;
}

export async function deleteSong(ctx, id) {
  assertCan(ctx, 'library', LEVEL.manage);
  const song = inChurch(ctx, await db.get('songs', id));
  const arrs = await db.byIndex('arrangements', 'songId', id);
  const files = await db.byIndex('files', 'songId', id);
  await db.atomic(['songs', 'arrangements', 'files'], (x) => {
    x.del('songs', id);
    arrs.forEach((a) => x.del('arrangements', a.id));
    files.forEach((f) => x.del('files', f.id));
  });
  await purgeForFiles(files.map((f) => f.id));
  await purgeCharts({ songId: id });
  await purgeRehearsals({ songId: id });
  await purgePeaks(files.map((f) => f.id));
  await log(ctx, 'delete', 'song', id, song.title);
  emit('library');
}

export function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/**
 * Busca canciones de la iglesia activa.
 * filters: { q, key, bpmMin, bpmMax, category, tags[], sort }
 * La búsqueda por tonalidad incluye las tonalidades de los arreglos.
 */
export async function listSongs(ctx, filters = {}) {
  assertCan(ctx, 'library', LEVEL.view);
  let songs = await db.byIndex('songs', 'churchId', ctx.church.id);
  const arrs = await db.byIndex('arrangements', 'churchId', ctx.church.id);
  const bySong = new Map();
  for (const a of arrs) {
    if (!bySong.has(a.songId)) bySong.set(a.songId, []);
    bySong.get(a.songId).push(a);
  }
  const q = normalizeText(filters.q).trim();
  if (q) {
    const words = q.split(/\s+/);
    songs = songs.filter((s) => {
      const hay = normalizeText([s.title, s.author, s.composer, s.artist, s.album, (s.tags || []).join(' ')].join(' '));
      return words.every((w) => hay.includes(w));
    });
  }
  if (filters.key) {
    const k = normalizeKey(filters.key);
    songs = songs.filter((s) => s.originalKey === k || (bySong.get(s.id) || []).some((a) => a.key === k));
  }
  if (filters.bpmMin != null && filters.bpmMin !== '') songs = songs.filter((s) => s.bpm != null && s.bpm >= Number(filters.bpmMin));
  if (filters.bpmMax != null && filters.bpmMax !== '') songs = songs.filter((s) => s.bpm != null && s.bpm <= Number(filters.bpmMax));
  if (filters.category) songs = songs.filter((s) => s.category === filters.category);
  if (filters.tags?.length) songs = songs.filter((s) => filters.tags.every((t) => (s.tags || []).includes(t)));
  const sort = filters.sort || 'title';
  songs.sort((a, b) =>
    sort === 'recent' ? (a.updatedAt < b.updatedAt ? 1 : -1) : sort === 'bpm' ? (a.bpm ?? 999) - (b.bpm ?? 999) : a.title.localeCompare(b.title, 'es')
  );
  return songs.map((s) => ({ ...s, arrangementCount: (bySong.get(s.id) || []).length }));
}

export async function allTags(ctx) {
  const songs = await db.byIndex('songs', 'churchId', ctx.church.id);
  const count = new Map();
  for (const s of songs) for (const t of s.tags || []) count.set(t, (count.get(t) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

// ---------- Arreglos ----------

export async function createArrangement(ctx, songId, data) {
  assertCan(ctx, 'library', LEVEL.edit);
  const song = inChurch(ctx, await db.get('songs', songId));
  const t = db.now();
  const arr = cleanArrangement(
    { key: song.originalKey, bpm: song.bpm, timeSig: song.timeSig, structure: [], notes: '', ...data },
    { id: db.uid(), songId, churchId: ctx.church.id, createdAt: t, updatedAt: t, version: 1 }
  );
  await db.add('arrangements', arr);
  await log(ctx, 'create', 'arrangement', arr.id, `${song.title} — ${arr.name}`);
  emit('library');
  return arr;
}

export async function updateArrangement(ctx, id, patch, expectedVersion) {
  assertCan(ctx, 'library', LEVEL.edit);
  const cur = inChurch(ctx, await db.get('arrangements', id), 'Arreglo no encontrado.');
  if (expectedVersion != null && cur.version !== expectedVersion) throw new ConflictError(cur);
  const arr = cleanArrangement(patch, cur);
  arr.version = cur.version + 1;
  arr.updatedAt = db.now();
  await db.put('arrangements', arr);
  const song = await db.get('songs', arr.songId);
  await log(ctx, 'update', 'arrangement', id, `${song?.title} — ${arr.name}`);
  if ('key' in patch && arr.key !== cur.key) {
    await notifyChurch(ctx, `«${song?.title}» (${arr.name}) ahora está en ${arr.key}.`, { link: `#/cancion/${arr.songId}` });
  }
  emit('library');
  return arr;
}

export async function deleteArrangement(ctx, id) {
  assertCan(ctx, 'library', LEVEL.edit);
  const arr = inChurch(ctx, await db.get('arrangements', id), 'Arreglo no encontrado.');
  const siblings = await db.byIndex('arrangements', 'songId', arr.songId);
  if (siblings.length < 2) throw new LibraryError('Una canción necesita al menos un arreglo.');
  const files = (await db.byIndex('files', 'songId', arr.songId)).filter((f) => f.arrangementId === id);
  await db.atomic(['arrangements', 'files'], (x) => {
    x.del('arrangements', id);
    files.forEach((f) => x.del('files', f.id));
  });
  await purgeForFiles(files.map((f) => f.id));
  await purgeCharts({ arrangementId: id });
  await purgeRehearsals({ arrangementId: id });
  await purgePeaks(files.map((f) => f.id));
  await log(ctx, 'delete', 'arrangement', id, arr.name);
  emit('library');
}

// ---------- Archivos ----------

export async function addFile(ctx, songId, file, { arrangementId = null } = {}) {
  assertCan(ctx, 'library', LEVEL.edit);
  inChurch(ctx, await db.get('songs', songId));
  if (arrangementId) {
    const a = inChurch(ctx, await db.get('arrangements', arrangementId), 'Arreglo no encontrado.');
    if (a.songId !== songId) throw new LibraryError('El arreglo no pertenece a esta canción.');
  }
  const kind = await validateFile(file);
  const row = {
    id: db.uid(),
    churchId: ctx.church.id,
    songId,
    arrangementId,
    kind,
    name: str(file.name, 200),
    mime: file.type || '',
    size: file.size,
    blob: file,
    createdAt: db.now(),
    createdBy: ctx.user.id,
  };
  await db.add('files', row);
  await log(ctx, 'upload', 'file', row.id, row.name);
  emit('library');
  const { blob, ...meta } = row;
  return meta;
}

export async function getFileMeta(ctx, id) {
  assertCan(ctx, 'library', LEVEL.view);
  const { blob, ...meta } = inChurch(ctx, await db.get('files', id), 'Archivo no encontrado.');
  return meta;
}

export async function getFileBlob(ctx, id) {
  assertCan(ctx, 'library', LEVEL.view);
  const f = inChurch(ctx, await db.get('files', id), 'Archivo no encontrado.');
  return f.blob;
}

export async function deleteFile(ctx, id) {
  assertCan(ctx, 'library', LEVEL.edit);
  const f = inChurch(ctx, await db.get('files', id), 'Archivo no encontrado.');
  await db.del('files', id);
  await purgeForFiles([id]);
  await purgePeaks([id]);
  await log(ctx, 'delete', 'file', id, f.name);
  emit('library');
}

export async function storageUsage(ctx) {
  const files = await db.byIndex('files', 'churchId', ctx.church.id);
  return files.reduce((n, f) => n + (f.size || 0), 0);
}
