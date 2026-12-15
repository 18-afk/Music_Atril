// Configuración de ensayo por arreglo: secciones marcadas en el tiempo del
// audio y metrónomo (BPM, primer tiempo, cuenta inicial).
// Lo comparte toda la iglesia. La mezcla (volúmenes, silencio, solo) y la
// velocidad se recuerdan solo en este dispositivo.
//
// Nada se inventa: no se ponen secciones ni BPM si nadie los marcó.

import * as db from '../core/db.js';
import { emit } from '../core/events.js';
import { LEVEL, assertCan } from '../core/permissions.js';
import { log } from '../core/activity.js';
import { kv } from '../core/kv.js';

export class RehearsalError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'RehearsalError';
  }
}

export const SECTION_COLORS = {
  intro: '#7c8aa5',
  verso: '#5b8def',
  'pre-coro': '#a678de',
  coro: '#c9a961',
  puente: '#4fb286',
  interludio: '#3fb0b8',
  instrumental: '#3fb0b8',
  tag: '#e07a9a',
  final: '#e07a5f',
  otro: '#8f8f99',
};

export function sectionColor(label) {
  const l = String(label || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  if (/pre.?coro|pre.?chorus/.test(l)) return SECTION_COLORS['pre-coro'];
  if (/coro|chorus/.test(l)) return SECTION_COLORS.coro;
  if (/intro/.test(l)) return SECTION_COLORS.intro;
  if (/vers|estrofa|verse/.test(l)) return SECTION_COLORS.verso;
  if (/puente|bridge/.test(l)) return SECTION_COLORS.puente;
  if (/interl|instrum|solo/.test(l)) return SECTION_COLORS.instrumental;
  if (/tag/.test(l)) return SECTION_COLORS.tag;
  if (/final|outro|ending|coda/.test(l)) return SECTION_COLORS.final;
  return SECTION_COLORS.otro;
}

const str = (v, max) => String(v ?? '').trim().slice(0, max);
const r3 = (n) => Math.round(n * 1000) / 1000;

export function cleanSections(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const start = Number(s?.start);
    const label = str(s?.label, 40);
    if (!Number.isFinite(start) || start < 0 || start > 6 * 3600 || !label) continue;
    out.push({ start: r3(start), label });
  }
  out.sort((a, b) => a.start - b.start);
  // dos marcas casi en el mismo punto: queda la última que se puso
  return out.filter((s, i) => i === out.length - 1 || out[i + 1].start - s.start >= 0.2).slice(0, 80);
}

function cleanClick(c = {}) {
  const bpm = c.bpm == null || c.bpm === '' ? null : Number(c.bpm);
  if (bpm != null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 320)) throw new RehearsalError('El BPM debe estar entre 20 y 320.');
  const offset = Number(c.offset) || 0;
  if (offset < 0 || offset > 600) throw new RehearsalError('El primer tiempo debe estar dentro de la canción.');
  return {
    bpm: bpm == null ? null : Math.round(bpm * 10) / 10,
    offset: r3(offset),
    countIn: [0, 1, 2].includes(Number(c.countIn)) ? Number(c.countIn) : 0,
  };
}

/** Tramo [inicio, fin) de la sección i. */
export function sectionRange(sections, i, duration) {
  const s = sections[i];
  if (!s) return null;
  const end = i + 1 < sections.length ? sections[i + 1].start : duration;
  return { start: s.start, end: Math.max(s.start, end) };
}

/** Índice de la sección que suena en t (o -1 antes de la primera marca). */
export function sectionAt(sections, t) {
  let idx = -1;
  for (let i = 0; i < sections.length; i++) if (sections[i].start <= t + 1e-6) idx = i;
  return idx;
}

/** Ganancias efectivas con silencio y solo (si alguna pista está en solo, solo suenan esas). */
export function effectiveGains(tracks, mix) {
  const anySolo = tracks.some((t) => mix[t.id]?.solo);
  const out = {};
  for (const t of tracks) {
    const m = mix[t.id] || {};
    const vol = m.vol == null ? 1 : Math.max(0, Math.min(1.5, Number(m.vol)));
    out[t.id] = m.mute || (anySolo && !m.solo) ? 0 : vol * vol; // curva cuadrática: el fader se siente natural
  }
  return out;
}

/** Tiempos por compás a partir del compás de la canción ('' = sin indicar). */
export function beatsPerBar(timeSig) {
  const m = String(timeSig || '').match(/^(\d{1,2})\/(\d{1,2})$/);
  return m ? Math.max(1, Math.min(16, Number(m[1]))) : 4;
}

/** BPM a partir de toques (promedio de los intervalos de los últimos toques). */
export function tapTempo(times) {
  const t = times.slice(-8);
  if (t.length < 3) return null;
  const d = [];
  for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
  const avg = d.reduce((a, b) => a + b, 0) / d.length;
  if (d.some((x) => Math.abs(x - avg) > avg * 0.35)) return null; // toques disparejos: no se adivina
  const bpm = 60 / avg;
  return bpm >= 20 && bpm <= 320 ? Math.round(bpm) : null;
}

/** Picos de una pista (0–255 cada 20 ms) para dibujar la onda sin decodificar de nuevo. */
export function computePeaks(channels, sampleRate, bucketSec = 0.02) {
  const len = channels[0].length;
  const size = Math.max(1, Math.round(sampleRate * bucketSec));
  const n = Math.ceil(len / size);
  const out = new Uint8Array(n);
  for (let b = 0; b < n; b++) {
    let m = 0;
    const end = Math.min(len, (b + 1) * size);
    for (const ch of channels) for (let i = b * size; i < end; i += 2) {
      const v = Math.abs(ch[i]);
      if (v > m) m = v;
    }
    out[b] = Math.min(255, Math.round(m * 255));
  }
  return out;
}

async function songInChurch(ctx, songId) {
  const s = await db.get('songs', songId);
  if (!s || s.churchId !== ctx.church.id) throw new RehearsalError('Canción no encontrada.');
  return s;
}

/** Arreglo y configuración de ensayo (o una vacía si nadie la ha guardado). */
export async function getSetup(ctx, songId, arrangementId) {
  assertCan(ctx, 'rehearsal', LEVEL.view);
  const song = await songInChurch(ctx, songId);
  const arrs = (await db.byIndex('arrangements', 'songId', songId)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const arr = arrs.find((a) => a.id === arrangementId) || arrs[0];
  if (!arr) throw new RehearsalError('La canción no tiene arreglos.');
  const saved = await db.get('rehearsals', arr.id);
  const setup = saved || {
    id: arr.id,
    churchId: ctx.church.id,
    songId,
    arrangementId: arr.id,
    sections: [],
    click: { bpm: arr.bpm ?? song.bpm ?? null, offset: 0, countIn: 0 },
    version: 0,
  };
  const files = (await db.byIndex('files', 'songId', songId))
    .filter((f) => f.kind === 'audio' && (!f.arrangementId || f.arrangementId === arr.id))
    .map(({ blob, ...m }) => m)
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  return { song, arrangement: arr, arrangements: arrs, setup, files };
}

export async function saveSetup(ctx, arrangementId, patch, expectedVersion) {
  assertCan(ctx, 'rehearsal', LEVEL.edit);
  const arr = await db.get('arrangements', arrangementId);
  if (!arr || arr.churchId !== ctx.church.id) throw new RehearsalError('Arreglo no encontrado.');
  const cur = (await db.get('rehearsals', arrangementId)) || {
    id: arr.id,
    churchId: ctx.church.id,
    songId: arr.songId,
    arrangementId: arr.id,
    sections: [],
    click: { bpm: arr.bpm ?? null, offset: 0, countIn: 0 },
    version: 0,
    createdAt: db.now(),
  };
  if (expectedVersion != null && cur.version !== expectedVersion) throw new RehearsalError('Alguien más cambió este ensayo. Vuelve a abrirlo para ver los cambios.');
  const next = { ...cur };
  if ('sections' in patch) next.sections = cleanSections(patch.sections);
  if ('click' in patch) next.click = cleanClick({ ...cur.click, ...patch.click });
  next.version = cur.version + 1;
  next.updatedAt = db.now();
  next.updatedBy = ctx.user.id;
  await db.put('rehearsals', next);
  if ('sections' in patch) await log(ctx, 'update', 'rehearsal', arr.id, `Secciones de ensayo (${next.sections.length})`);
  emit('rehearsal');
  return next;
}

export async function purgeRehearsals({ songId, arrangementId }) {
  const rows = songId ? await db.byIndex('rehearsals', 'songId', songId) : [await db.get('rehearsals', arrangementId)].filter(Boolean);
  for (const r of rows) await db.del('rehearsals', r.id);
}

// ---------- caché de ondas (solo en el dispositivo) ----------

export async function getPeaks(fileId) {
  return (await db.get('waveforms', fileId))?.peaks || null;
}

export async function savePeaks(fileId, peaks, duration) {
  await db.put('waveforms', { id: fileId, peaks, duration });
}

export async function purgePeaks(fileIds) {
  for (const id of fileIds) await db.del('waveforms', id);
}

// ---------- mezcla y velocidad de este dispositivo ----------

export function loadMix(arrangementId) {
  try {
    return JSON.parse(kv.get(`ma.mix.${arrangementId}`) || '{}') || {};
  } catch {
    return {};
  }
}

export function storeMix(arrangementId, mix) {
  kv.set(`ma.mix.${arrangementId}`, JSON.stringify(mix));
}
