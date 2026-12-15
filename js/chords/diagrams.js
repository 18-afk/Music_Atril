// Diagramas de acordes: guitarra (posiciones reales de chords-db, MIT) y piano (calculado).
import { parseChord, chordNotes, noteName } from './theory.js';

let dbPromise = null;
function guitarDb() {
  if (!dbPromise) dbPromise = fetch(new URL('../../vendor/chords-db/guitar.json', import.meta.url)).then((r) => r.json());
  return dbPromise;
}

const DB_KEYS = { 0: 'C', 1: 'Csharp', 2: 'D', 3: 'Eb', 4: 'E', 5: 'F', 6: 'Fsharp', 7: 'G', 8: 'Ab', 9: 'A', 10: 'Bb', 11: 'B' };
const DB_BASS = { 0: 'C', 1: 'C#', 2: 'D', 3: 'D#', 4: 'E', 5: 'F', 6: 'F#', 7: 'G', 8: 'G#', 9: 'A', 10: 'Bb', 11: 'B' };

/** Traduce el sufijo escrito al nombre que usa la base de datos de guitarra. */
export function dbSuffix(suffix) {
  const s = suffix.replace(/[()\s,]/g, '').replace(/^(min|mi(?!n)|-(?!5))/, 'm').replace(/^(Maj|MA|M(?!a)|Δ)/, 'maj').replace(/°7|o7/, 'dim7').replace(/°|^o$/, 'dim').replace(/ø7?/, 'm7b5').replace(/\+(?=$)/, 'aug').replace(/^\+/, 'aug');
  const map = {
    '': 'major', m: 'minor', maj: 'major', '5': 'major', '2': 'sus2', '4': 'sus4', sus: 'sus4', sus4: 'sus4', sus2: 'sus2', add2: 'add9', add9: 'add9',
    madd9: 'madd9', madd2: 'madd9', '6/9': '69', '69': '69', m69: 'm69', 'm6/9': 'm69', maj7: 'maj7', maj9: 'maj9', maj11: 'maj11', maj13: 'maj13',
    mmaj7: 'mmaj7', mmaj9: 'mmaj9', m7: 'm7', m9: 'm9', m11: 'm11', m6: 'm6', m7b5: 'm7b5', dim: 'dim', dim7: 'dim7', aug: 'aug', aug7: 'aug7', '7#5': 'aug7',
    '6': '6', '7': '7', '9': '9', '11': '11', '13': '13', '7sus4': '7sus4', '7sus': '7sus4', '7b5': '7b5', '7b9': '7b9', '7#9': '7#9', '9#11': '9#11',
    maj7b5: 'maj7b5', 'maj7#5': 'maj7#5', alt: 'alt', '9b5': '9b5', aug9: 'aug9', 'm(maj7)': 'mmaj7',
  };
  return map[s] ?? null;
}

/** Busca la posición de guitarra. Devuelve { positions, suffix, approx } o null. */
export async function guitarShapes(chordText, semis = 0) {
  const c = parseChord(chordText);
  if (!c) return null;
  const db = await guitarDb();
  const root = (c.root + semis + 120) % 12;
  const list = db.chords[DB_KEYS[root]] || [];
  let suf = dbSuffix(c.suffix);
  let approx = false;
  if (suf == null) {
    suf = /^(m(?!aj)|min|-)/.test(c.suffix) ? 'minor' : 'major';
    approx = true;
  }
  let entry = null;
  if (c.bass != null) {
    const bass = DB_BASS[(c.bass + semis + 120) % 12];
    entry = list.find((e) => e.suffix === (suf === 'minor' ? 'm/' : '/') + bass);
  }
  if (!entry) {
    entry = list.find((e) => e.suffix === suf);
    if (c.bass != null) approx = true;
  }
  return entry ? { positions: entry.positions, approx } : null;
}

export function guitarSVG(pos, label, { approx = false } = {}) {
  const W = 92, H = 112, x0 = 18, y0 = 26, sw = 12, fh = 15, frets = 5;
  let svg = `<svg class="gdiag" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Guitarra ${label}">`;
  svg += `<text x="${W / 2}" y="12" text-anchor="middle" class="dl">${label}${approx ? '*' : ''}</text>`;
  if (pos.baseFret > 1) svg += `<text x="${x0 - 6}" y="${y0 + fh * 0.7}" text-anchor="end" class="df">${pos.baseFret}</text>`;
  else svg += `<rect x="${x0}" y="${y0 - 3}" width="${sw * 5}" height="3" class="nut"/>`;
  for (let i = 0; i < 6; i++) svg += `<line x1="${x0 + i * sw}" y1="${y0}" x2="${x0 + i * sw}" y2="${y0 + fh * frets}" class="gs"/>`;
  for (let f = 0; f <= frets; f++) svg += `<line x1="${x0}" y1="${y0 + f * fh}" x2="${x0 + sw * 5}" y2="${y0 + f * fh}" class="gf"/>`;
  for (const b of pos.barres || []) {
    const idx = pos.frets.map((f, i) => (f === b ? i : -1)).filter((i) => i >= 0);
    if (idx.length > 1) svg += `<rect x="${x0 + idx[0] * sw - 5}" y="${y0 + (b - 0.5) * fh - 5}" width="${(idx[idx.length - 1] - idx[0]) * sw + 10}" height="10" rx="5" class="gd"/>`;
  }
  pos.frets.forEach((f, i) => {
    const x = x0 + i * sw;
    if (f === -1) svg += `<text x="${x}" y="${y0 - 6}" text-anchor="middle" class="dx">×</text>`;
    else if (f === 0) svg += `<circle cx="${x}" cy="${y0 - 9}" r="3.2" class="go"/>`;
    else svg += `<circle cx="${x}" cy="${y0 + (f - 0.5) * fh}" r="4.6" class="gd"/>`;
  });
  return svg + '</svg>';
}

/** Teclado de dos octavas con las notas del acorde resaltadas (el bajo en otro tono). */
export function pianoSVG(chordText, semis = 0, opts = {}) {
  const info = chordNotes(chordText, semis);
  if (!info.notes) return '';
  const label = opts.label || chordText;
  const whites = [0, 2, 4, 5, 7, 9, 11];
  const blacks = [1, 3, 6, 8, 10];
  const ww = 11, wh = 46, bw = 7, bh = 28, n = 14, x0 = 4, y0 = 18;
  // Voicing: el bajo en la primera octava (si hay inversión) y el acorde desde la raíz.
  const lit = new Map();
  const bass = info.bass ?? null;
  let base = info.root;
  const ordered = [...info.notes].sort((a, b) => ((a - info.root + 12) % 12) - ((b - info.root + 12) % 12));
  let last = -1;
  for (const pc of ordered) {
    let abs = pc < base ? pc + 12 : pc;
    while (abs <= last) abs += 12;
    if (abs < 24) lit.set(abs, 'on');
    last = abs;
  }
  if (bass != null) lit.set(bass, 'bass');
  const W = x0 * 2 + ww * n;
  let svg = `<svg class="pdiag" viewBox="0 0 ${W} ${y0 + wh + 4}" width="${W}" height="${y0 + wh + 4}" role="img" aria-label="Piano ${label}">`;
  svg += `<text x="${W / 2}" y="12" text-anchor="middle" class="dl">${label}</text>`;
  let wi = 0;
  const pos = {};
  for (let k = 0; k < 24; k++) {
    if (whites.includes(k % 12)) {
      pos[k] = x0 + wi * ww;
      svg += `<rect x="${pos[k]}" y="${y0}" width="${ww}" height="${wh}" class="pw ${lit.get(k) || ''}"/>`;
      wi++;
    }
  }
  for (let k = 0; k < 24; k++) {
    if (blacks.includes(k % 12)) {
      const x = pos[k - 1] + ww - bw / 2;
      svg += `<rect x="${x}" y="${y0}" width="${bw}" height="${bh}" class="pb ${lit.get(k) || ''}"/>`;
    }
  }
  return svg + '</svg>';
}

export function notesLabel(chordText, semis = 0, spelling = 'sharps') {
  const info = chordNotes(chordText, semis);
  return (info.notes || []).map((pc) => noteName(pc, { spelling })).join(' · ');
}
