// Teoría de acordes: lectura, transposición y notación (americana, latina, numérica).
// Un acorde se representa como { root, suffix, bass } con root/bass en clases de
// altura (0 = C … 11 = B) más la letra original para respetar la ortografía.

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LATIN = { Do: 'C', Re: 'D', Mi: 'E', Fa: 'F', Sol: 'G', La: 'A', Si: 'B' };
const TO_LATIN = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// Tonalidades que se escriben con bemoles (mayores y menores).
const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm']);

export const KEY_CHOICES = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Tokens válidos del sufijo de un acorde, del más largo al más corto. */
const SUFFIX_TOKENS = [
  'maj13', 'maj11', 'maj9', 'maj7', 'Maj7', 'MA7', 'M7', 'Δ7', 'Δ', 'maj', 'Maj', 'M',
  'min', 'mi', 'm', '-',
  'dim7', 'dim', '°7', '°', 'o7', 'o', 'ø7', 'ø', 'aug', '+',
  'sus4', 'sus2', 'sus',
  'add13', 'add11', 'add9', 'add4', 'add2',
  '13', '11', '9', '7', '69', '6/9', '6', '5', '4', '2',
  'b13', '#11', '#9', 'b9', '#5', 'b5', '-5', '+5', 'alt',
  '(', ')', ',', '/',
];

function parseNote(str, latinFirst = true) {
  if (latinFirst) {
    for (const [lat, en] of Object.entries(LATIN)) {
      if (str.startsWith(lat)) {
        const acc = str.slice(lat.length).match(/^(##|bb|#|b|♯|♭)?/)[0];
        return { letter: en, acc: normAcc(acc), len: lat.length + acc.length, latin: true };
      }
    }
  }
  const m = str.match(/^([A-G])(##|bb|#|b|♯|♭)?/);
  if (!m) return null;
  return { letter: m[1], acc: normAcc(m[2] || ''), len: m[0].length, latin: false };
}

function normAcc(a) {
  return a.replace(/♯/g, '#').replace(/♭/g, 'b');
}

function pcOf(n) {
  let pc = LETTER_PC[n.letter];
  for (const c of n.acc) pc += c === '#' ? 1 : -1;
  return ((pc % 12) + 12) % 12;
}

function validSuffix(s) {
  let rest = s;
  while (rest.length) {
    const t = SUFFIX_TOKENS.find((tok) => rest.startsWith(tok));
    if (!t) return false;
    rest = rest.slice(t.length);
  }
  return true;
}

/** Lee un acorde ("C#m7b5/G", "Rem7", "Bb/D"). Devuelve null si no es un acorde. */
export function parseChord(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 24) return null;
  // Primero como cifrado latino ("Sol7", "Rem"); si no encaja, como americano ("Faug").
  return parseWith(s, true) || parseWith(s, false);
}

function parseWith(s, latinFirst) {
  const root = parseNote(s, latinFirst);
  if (!root) return null;
  let rest = s.slice(root.len);
  let bass = null;
  const slash = rest.lastIndexOf('/');
  if (slash >= 0) {
    const b = parseNote(rest.slice(slash + 1), true) || parseNote(rest.slice(slash + 1), false);
    if (b && b.len === rest.length - slash - 1) {
      bass = b;
      rest = rest.slice(0, slash);
    }
  }
  if (!validSuffix(rest)) return null;
  return {
    root: pcOf(root),
    rootName: root.letter + root.acc,
    suffix: rest,
    bass: bass ? pcOf(bass) : null,
    bassName: bass ? bass.letter + bass.acc : null,
    latin: root.latin,
  };
}

export function isChord(text) {
  return parseChord(text) !== null;
}

export function isMinorSuffix(suffix) {
  return /^(m(?!aj)|min|mi(?!n)|-(?!5))/.test(suffix);
}

/** ¿La tonalidad usa bemoles? Acepta "Eb", "Dm", etc. */
export function prefersFlats(key) {
  if (!key) return false;
  return FLAT_KEYS.has(key) || (key.length > 1 && key[1] === 'b');
}

export function noteName(pc, { spelling = 'sharps', notation = 'american' } = {}) {
  const n = (spelling === 'flats' ? FLATS : SHARPS)[((pc % 12) + 12) % 12];
  if (notation !== 'latin') return n;
  return TO_LATIN[n[0]] + n.slice(1);
}

/** Decide sostenidos o bemoles: 'auto' sigue la tonalidad destino. */
export function spellingFor(key, pref = 'auto') {
  if (pref === 'sharps' || pref === 'flats') return pref;
  return prefersFlats(key) ? 'flats' : 'sharps';
}

export function keyPc(key) {
  const c = parseChord(key);
  return c ? c.root : null;
}

/** Semitonos para ir de una tonalidad a otra (−5..+6, el camino más corto). */
export function semitonesBetween(fromKey, toKey) {
  const a = keyPc(fromKey);
  const b = keyPc(toKey);
  if (a == null || b == null) return 0;
  let d = (((b - a) % 12) + 12) % 12;
  if (d > 6) d -= 12;
  return d;
}

export function transposeKey(key, semis, pref = 'auto') {
  const c = parseChord(key);
  if (!c) return key;
  const minor = isMinorSuffix(c.suffix);
  const pc = (c.root + semis + 120) % 12;
  // Para elegir ortografía de una tonalidad, probamos ambas y usamos la convencional.
  if (pref === 'auto') {
    const sharp = SHARPS[pc] + (minor ? 'm' : '');
    const flat = FLATS[pc] + (minor ? 'm' : '');
    if (sharp === flat) return sharp;
    const common = minor ? ['C#m', 'F#m', 'G#m', 'Bbm', 'Ebm', 'D#m'] : ['Db', 'Eb', 'F#', 'Ab', 'Bb'];
    return common.includes(flat) ? flat : common.includes(sharp) ? sharp : flat;
  }
  return (pref === 'flats' ? FLATS : SHARPS)[pc] + (minor ? 'm' : '');
}

const DEGREE_NAMES = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];

/** Grado numérico (sistema Nashville) respecto a la tonalidad. En menor se numera desde su relativa mayor. */
export function degreeOf(pc, key) {
  const c = parseChord(key);
  if (!c) return '?';
  const tonic = isMinorSuffix(c.suffix) ? (c.root + 3) % 12 : c.root;
  return DEGREE_NAMES[(((pc - tonic) % 12) + 12) % 12];
}

/**
 * Escribe un acorde en la notación pedida, transpuesto `semis` semitonos.
 * opts: { semis, key (tonalidad destino), spelling: auto|sharps|flats, notation: american|latin|numbers }
 */
export function formatChord(chord, { semis = 0, key = '', spelling = 'auto', notation = 'american' } = {}) {
  if (typeof chord === 'string') chord = parseChord(chord);
  if (!chord) return '';
  const root = (chord.root + semis + 120) % 12;
  const bass = chord.bass == null ? null : (chord.bass + semis + 120) % 12;
  if (notation === 'numbers' && key) {
    return degreeOf(root, key) + displaySuffix(chord.suffix) + (bass == null ? '' : '/' + degreeOf(bass, key));
  }
  let sp = spellingFor(key, spelling);
  // Sin transponer y sin preferencia explícita se respeta lo que escribió el autor.
  if (!semis && spelling === 'auto' && !key) sp = /b/.test(chord.rootName.slice(1)) ? 'flats' : 'sharps';
  const opts = { spelling: sp, notation };
  return noteName(root, opts) + displaySuffix(chord.suffix) + (bass == null ? '' : '/' + noteName(bass, opts));
}

function displaySuffix(s) {
  return s;
}

export function transposeChordText(text, semis, opts = {}) {
  const c = parseChord(text);
  return c ? formatChord(c, { semis, ...opts }) : text;
}

// ---------- Notas del acorde (para piano y validación) ----------

/** Intervalos (semitonos desde la raíz) que forman el acorde. */
export function chordIntervals(suffix) {
  let s = suffix.replace(/[(),]/g, '');
  const set = new Set([0]);
  let third = 4;
  let fifth = 7;
  const take = (re) => {
    const m = s.match(re);
    if (m) s = s.replace(re, '');
    return !!m;
  };
  if (take(/^(m(?!aj)|min|mi(?!n)|-(?!5))/)) third = 3;
  if (take(/^(dim7|°7|o7)/)) {
    third = 3;
    fifth = 6;
    set.add(9);
  } else if (take(/^(dim|°|o)/)) {
    third = 3;
    fifth = 6;
  } else if (take(/^(ø7|ø)/)) {
    third = 3;
    fifth = 6;
    set.add(10);
  } else if (take(/^(aug|\+)(?![0-9])/)) fifth = 8;
  if (take(/^5/)) third = null;
  let seventh = null;
  const ext = s.match(/^(maj|Maj|MA|M|Δ)?(13|11|9|7)?/);
  if (ext && ext[0]) {
    s = s.slice(ext[0].length);
    const major7 = !!ext[1];
    const n = ext[2] ? Number(ext[2]) : major7 ? 7 : null;
    if (n) {
      seventh = major7 ? 11 : 10;
      if (n >= 9) set.add(14);
      if (n >= 11) set.add(17);
      if (n >= 13) set.add(21);
    }
  }
  if (take(/^6\/?9/)) {
    set.add(9);
    set.add(14);
  } else if (take(/^6/)) set.add(9);
  if (take(/^sus4|^sus(?!2)/)) third = 5;
  else if (take(/^sus2/)) third = 2;
  while (s.length) {
    if (take(/^add(13|11|9|4|2)/)) {
      const n = Number(RegExp.lastMatch.slice(3));
      set.add({ 2: 2, 4: 5, 9: 14, 11: 17, 13: 21 }[n]);
    } else if (take(/^(b5|-5)/)) fifth = 6;
    else if (take(/^(#5|\+5)/)) fifth = 8;
    else if (take(/^b9/)) set.add(13);
    else if (take(/^#9/)) set.add(15);
    else if (take(/^#11/)) set.add(18);
    else if (take(/^b13/)) set.add(20);
    else if (take(/^alt/)) {
      seventh = 10;
      set.add(13);
      set.add(15);
      fifth = 6;
    } else if (take(/^(sus4|sus)/)) third = 5;
    else if (take(/^sus2/)) third = 2;
    else if (take(/^(7|9|11|13)/)) {
      seventh = seventh ?? 10;
      const n = Number(RegExp.lastMatch);
      if (n >= 9) set.add(14);
      if (n >= 11) set.add(17);
      if (n >= 13) set.add(21);
    } else if (take(/^2/)) set.add(2);
    else if (take(/^4/)) set.add(5);
    else s = s.slice(1);
  }
  if (third != null) set.add(third);
  set.add(fifth);
  if (seventh != null) set.add(seventh);
  return [...set].sort((a, b) => a - b);
}

/** Clases de altura del acorde (incluye el bajo). */
export function chordNotes(chord, semis = 0) {
  if (typeof chord === 'string') chord = parseChord(chord);
  if (!chord) return [];
  const root = (chord.root + semis + 120) % 12;
  const notes = chordIntervals(chord.suffix).map((i) => (root + i) % 12);
  const bass = chord.bass == null ? null : (chord.bass + semis + 120) % 12;
  return { root, bass, notes: [...new Set(notes)] };
}
