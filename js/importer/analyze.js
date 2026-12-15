// Reconstrucción musical de un documento importado.
//
// Recibe las líneas de texto que salieron del archivo (PDF, Word, TXT u OCR) y
// devuelve el cifrado en el formato del editor, más los datos que el documento
// declara de forma explícita (título, tono, BPM, compás, autor).
//
// Reglas:
//  - Nada se inventa. El tono, el BPM y el compás solo se llenan si el documento
//    los dice. La tonalidad que se deduce de los acordes es solo una sugerencia.
//  - Todo lo dudoso se marca para revisión con el número de línea del resultado.
//
// Cada línea de entrada: { text, xs?, conf?, wconf?, page?, pageStart? }
//   xs     posición horizontal de cada carácter (PDF/OCR) para ubicar los acordes
//          sobre la sílaba correcta aunque la letra no sea monoespaciada.
//   conf   confianza del OCR para la línea (0–100).
//   wconf  [{ start, end, conf }] confianza por palabra (OCR).

import { parseChord, isMinorSuffix, keyPc, noteName } from '../chords/theory.js';
import { sectionType, isRhythmLine } from '../chords/chordpro.js';

const TIME_SIG_RE = /^\d{1,2}\/(2|4|8|16)$/;
const BAR_RE = /^(\|+:?|:?\|+|%|x\d+|\d+x|\(x?\d+x?\)|\/+|-+|\.+|N\.?C\.?|\*|\(+|\)+)$/i;
const LABEL_WORDS =
  'intro(?:ducci[oó]n)?|verso|verse|estrofa|pre[-\\s]?coro|pre[-\\s]?chorus|post[-\\s]?coro|post[-\\s]?chorus|coro|chorus|estribillo|refr[aá]n|refrain|puente|bridge|interludio|interlude|instrumental|solo|tag|vamp|final|outro|ending|coda';
const HEADER_RE = new RegExp(
  `^\\s*([\\[(]?)\\s*(${LABEL_WORDS})\\b\\.?\\s*(\\d+)?\\s*([\\])]?)\\s*(?:\\(?\\s*(?:[x×]\\s*(\\d+)|(\\d+)\\s*[x×])\\s*\\)?)?\\s*([:.\\-–]?)\\s*`,
  'i'
);
const ABBR_RE = /^\s*\[?\s*(PC|CH|V|C|P|B)\s*(\d+)?\s*([\]:.])\s*/;
const ABBR = { V: 'Verso', C: 'Coro', CH: 'Coro', PC: 'Pre-coro', P: 'Puente', B: 'Puente' };
const CREDIT_RE = /©|\(c\)\s*\d{4}|copyright|\bccli\b|derechos reservados|all rights reserved/i;
const PAGE_RE = /^\s*(?:(?:p[aá]g(?:ina)?|page)\.?\s*\d{1,3}(?:\s*(?:\/|de|of)\s*\d{1,3})?|\d{1,3}\s*(?:\/|de|of)\s*\d{1,3})\s*$/i;

// ---------------------------------------------------------------------------
// Tokens de acordes

/** Lee una palabra de una línea de acordes. */
function chordToken(raw) {
  const bare = raw.replace(/^[([]+|[)\]*'’]+$/g, '').replace(/♯/g, '#').replace(/♭/g, 'b');
  if (bare && parseChord(bare)) return [{ chord: bare, off: raw.indexOf(bare[0]), raw }];
  // «G-D-Em» o «G–D»: varios acordes unidos por guiones.
  if (/[-–]/.test(bare)) {
    const parts = bare.split(/[-–]/);
    if (parts.length > 1 && parts.every((p) => p && parseChord(p))) {
      let off = raw.indexOf(parts[0][0]);
      return parts.map((p) => {
        const r = { chord: p, off };
        off += p.length + 1;
        return r;
      });
    }
  }
  return null;
}

/**
 * Analiza una línea como posible línea de acordes.
 * Devuelve null si es letra. Si es de acordes: { items: [{col, chord}|{col, bar}|{col, unknown}], unknown, sure }
 */
export function chordLine(text, { ocr = false } = {}) {
  const items = [];
  let chords = 0;
  const unknown = [];
  const fixed = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if (BAR_RE.test(tok)) {
      items.push({ col: m.index, bar: normBar(tok) });
      continue;
    }
    let cs = chordToken(tok);
    if (!cs && ocr) {
      const fx = ocrFix(tok);
      if (fx) {
        cs = [{ chord: fx, off: 0 }];
        fixed.push([tok, fx]);
      }
    }
    if (cs) {
      for (const c of cs) items.push(c.raw ? { col: m.index, chord: c.chord, text: c.raw.replace(/[*'’,]+$/, '') } : { col: m.index + c.off, chord: c.chord });
      chords += cs.length;
    } else {
      items.push({ col: m.index, unknown: tok });
      unknown.push(tok);
    }
  }
  if (!chords) return null;
  if (!unknown.length) return { items, unknown, fixed, sure: !fixed.length };
  // Línea de acordes con alguna palabra que no se reconoce (típico del OCR: «Bh», «Cc»).
  const chordish = unknown.every((u) => u.length <= 6 && /^[A-G(]/.test(u) && !/^[A-Z][a-záéíóúñ]{3,}$/.test(u));
  const ink = text.replace(/\s/g, '').length;
  const sparse = text.trim().length >= 6 && ink / text.trim().length < 0.5;
  if (chordish && (sparse || chords >= unknown.length * 2)) return { items, unknown, fixed, sure: false };
  return null;
}

/** La persona dijo que es una línea de acordes: se lee todo lo que se pueda como acorde. */
function forceChordLine(text, ocr) {
  const r = chordLine(text, { ocr });
  if (r) return r;
  const items = [];
  const unknown = [];
  const fixed = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if (BAR_RE.test(tok)) items.push({ col: m.index, bar: normBar(tok) });
    else {
      const cs = chordToken(tok) || (ocr && ocrFix(tok) ? [{ chord: ocrFix(tok), off: 0 }] : null);
      if (cs) for (const c of cs) items.push({ col: m.index + c.off, chord: c.chord });
      else {
        items.push({ col: m.index, unknown: tok });
        unknown.push(tok);
      }
    }
  }
  return { items, unknown, fixed, sure: false };
}

/** Confusiones típicas del OCR en acordes: «Arn» → Am, «Bh» → Bb, «Cc» → C. */
function ocrFix(tok) {
  const cands = [
    tok.replace(/rn/g, 'm'),
    tok.replace(/^([A-G])h/, '$1b'),
    tok.replace(/^([A-G])\1$/i, '$1').replace(/^([a-g])$/, (x) => x.toUpperCase()),
    tok.replace(/^([A-G])[cC]$/, '$1'),
    tok.replace(/^([A-G](?:#|b)?m?)[Il|]$/, '$1'),
    tok.replace(/^([A-G](?:#|b)?m?)[lI]$/, '$17'),
    tok.replace(/O/g, '0').replace(/^([A-G])0/, '$1°'),
  ];
  for (const c of cands) if (c !== tok && parseChord(c)) return c;
  return null;
}

function normBar(t) {
  const n = t.match(/^\(?x?(\d+)x?\)?$/i);
  if (n && /x/i.test(t)) return `x${n[1]}`;
  if (/^-+$|^\.+$/.test(t)) return '';
  if (/^\*$/.test(t)) return '';
  return t;
}

// ---------------------------------------------------------------------------
// Encabezados de sección

function titleCase(s) {
  const t = s.trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function niceLabel(word, num) {
  let w = titleCase(word).replace(/^pre[\s-]?(coro|chorus)/i, (_, x) => `Pre-${x.toLowerCase()}`);
  w = w.replace(/^post[\s-]?(coro|chorus)/i, (_, x) => `Post-${x.toLowerCase()}`);
  return num ? `${w} ${num}` : w;
}

/**
 * ¿La línea abre una sección? Devuelve { label, rep, rest, restAt, guessed } o null.
 *   rest/restAt: lo que sigue al encabezado en la misma línea (acordes o letra).
 */
export function sectionHeader(text) {
  const m = text.match(HEADER_RE);
  if (m) {
    const rest = text.slice(m[0].length);
    const delimited = Boolean(m[1] || m[4] || m[7]);
    const allCaps = m[2] === m[2].toUpperCase();
    if (rest.trim() && !chordLine(rest) && !(delimited && (m[7] === ':' || m[4]))) return null;
    if (!rest.trim() && !delimited && !allCaps && text.trim().split(/\s+/).length > 3) return null;
    return { label: niceLabel(m[2], m[3]), rep: Number(m[5] || m[6]) || 0, rest, restAt: m[0].length, guessed: false };
  }
  const a = text.match(ABBR_RE);
  if (a) {
    const rest = text.slice(a[0].length);
    if (rest.trim() && !chordLine(rest)) return null;
    return { label: niceLabel(ABBR[a[1]], a[2]), rep: 0, rest, restAt: a[0].length, guessed: false };
  }
  // «1.» o «2)» solo en la línea: estrofa numerada.
  const n = text.match(/^\s*(\d{1,2})\s*[.)]\s*$/);
  if (n) return { label: `Verso ${n[1]}`, rep: 0, rest: '', restAt: text.length, guessed: true };
  return null;
}

// ---------------------------------------------------------------------------
// Datos del documento

const KEY_FIELD = /\b(?:tono|tonalidad|key|clave|tonality)\b\s*(?:of\s*)?[:=\-–]?\s*((?:Do|Re|Mi|Fa|Sol|La|Si|[A-G])(?:#|b|♯|♭)?(?:m(?!a)|-)?)(\s*(?:mayor|major|menor|minor|maj|min)\b)?/i;
const BPM_FIELD = /(?:\b(?:bpm|tempo|velocidad)\b\s*[:=\-–]?\s*(\d{2,3}(?:[.,]\d)?)|(\d{2,3})\s*bpm\b|[♩♪]\s*=\s*(\d{2,3}))/i;
const TS_FIELD = /\b(?:comp[aá]s|time(?:\s*signature)?|m[eé]trica|signature)\b\s*[:=\-–]?\s*(\d{1,2}\s*\/\s*\d{1,2})/i;
const CAPO_FIELD = /\bcapo(?:traste)?\b\s*(?:en\s*)?[:=\-–]?\s*(\d{1,2})/i;
const TITLE_FIELD = /^\s*(?:t[ií]tulo|title|canci[oó]n|song)\s*[:\-–]\s*(.+)$/i;
const ARTIST_FIELD = /^\s*(?:autor(?:es)?|artista|letra\s*y\s*m[uú]sica|m[uú]sica\s*y\s*letra|compositor(?:es)?|int[eé]rprete|artist|author|written\s*by|by|por)\s*[:\-–]?\s+(.+)$/i;

function readKey(m) {
  let k = m[1].replace(/♯/g, '#').replace(/♭/g, 'b');
  k = k.charAt(0).toUpperCase() + k.slice(1);
  const mode = (m[2] || '').trim().toLowerCase();
  if (k.endsWith('-')) k = k.slice(0, -1) + 'm';
  const c = parseChord(k);
  if (!c) return { ok: false, raw: m[0].trim() };
  const minor = isMinorSuffix(c.suffix) || /menor|minor|min/.test(mode);
  if (c.suffix && !isMinorSuffix(c.suffix)) return { ok: false, raw: m[0].trim() };
  const name = c.rootName + (minor ? 'm' : '');
  return { ok: true, key: name, latin: c.latin };
}

/** Quita de la línea los datos reconocidos y devuelve lo que quede. */
function readMeta(text, meta, flags, outLine) {
  let rest = text;
  let found = false;
  const take = (re, fn) => {
    const m = rest.match(re);
    if (!m) return;
    found = true;
    fn(m);
    rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
  };
  take(KEY_FIELD, (m) => {
    const r = readKey(m);
    if (!r.ok) flags.push({ line: outLine, kind: 'meta', msg: `El documento indica «${r.raw}» pero no lo reconozco como tonalidad.` });
    else if (meta.key && meta.key !== r.key) flags.push({ line: outLine, kind: 'meta', msg: `El documento menciona dos tonos: ${meta.key} y ${r.key}. Se usó ${meta.key}.` });
    else meta.key = r.key;
  });
  if (!found) {
    // «Tono: H» o «Key: ???»: se menciona pero no se entiende → se marca, no se adivina.
    take(/\b(?:tono|tonalidad|key|clave)\b\s*[:=]\s*(\S+)/i, (m) => flags.push({ line: outLine, kind: 'meta', msg: `El documento indica «${m[0].trim()}» pero no lo reconozco como tonalidad.` }));
  }
  take(BPM_FIELD, (m) => {
    const n = Number(String(m[1] || m[2] || m[3]).replace(',', '.'));
    if (n < 30 || n > 300) flags.push({ line: outLine, kind: 'meta', msg: `BPM fuera de rango en el documento (${n}).` });
    else if (meta.bpm && meta.bpm !== n) flags.push({ line: outLine, kind: 'meta', msg: `El documento menciona dos tempos: ${meta.bpm} y ${n}. Se usó ${meta.bpm}.` });
    else meta.bpm = n;
  });
  take(TS_FIELD, (m) => {
    const ts = m[1].replace(/\s/g, '');
    if (!TIME_SIG_RE.test(ts)) flags.push({ line: outLine, kind: 'meta', msg: `Compás «${ts}» no válido.` });
    else meta.timeSig = meta.timeSig || ts;
  });
  take(CAPO_FIELD, (m) => (meta.capo = Number(m[1])));
  const cleaned = rest.replace(/[|·•,;]/g, ' ').trim();
  return { found, rest: cleaned };
}

// ---------------------------------------------------------------------------
// Ubicación de acordes sobre la letra

/** Índice de la letra que queda bajo la posición x (o columna). */
function mapColumn(chordLineObj, col, lyric, lyricXs, lyricShift) {
  if (chordLineObj.xs && lyricXs && lyricXs.length) {
    const x = chordLineObj.xs[col];
    if (x != null) {
      const n = lyricXs.length;
      if (x < lyricXs[0]) return 0;
      const last = lyricXs[n - 1];
      const charW = n > 1 ? (last - lyricXs[0]) / (n - 1) || 6 : 6;
      if (x > last + charW * 0.6) return n + Math.max(1, Math.round((x - last) / charW) - 1);
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.abs(lyricXs[i] - x);
        if (d < bestD - 0.01) {
          bestD = d;
          best = i;
        }
      }
      // Si cae en un espacio justo antes de una palabra, va con la palabra.
      if (lyric[best] === ' ' && lyric[best + 1] && lyric[best + 1] !== ' ') best++;
      // En letra proporcional u OCR la posición es aproximada: si cae en la segunda
      // letra de una palabra y está muy cerca del inicio, se coloca al inicio.
      else if (best >= 1 && lyric[best - 1] !== ' ' && (best === 1 || lyric[best - 2] === ' ') && Math.abs(x - lyricXs[best - 1]) < charW * 1.1) best--;
      return best;
    }
  }
  return Math.max(0, col - lyricShift);
}

function lowConfidence(line, start, end) {
  if (!line.wconf) return null;
  let low = null;
  for (const w of line.wconf) if (w.start < end && w.end > start && w.conf < 65) low = Math.min(low ?? 100, w.conf);
  return low;
}

// ---------------------------------------------------------------------------
// Sugerencia de tonalidad (no se guarda sola: solo se ofrece)

const MAJOR_DEGREES = [
  [0, 'maj'], [2, 'min'], [4, 'min'], [5, 'maj'], [7, 'maj'], [9, 'min'], [11, 'dim'],
];

function quality(c) {
  if (/dim|°|o7?$/.test(c.suffix)) return 'dim';
  return isMinorSuffix(c.suffix) ? 'min' : 'maj';
}

export function suggestKey(chordNames) {
  const cs = chordNames.map((n) => parseChord(n)).filter(Boolean);
  if (cs.length < 3) return null;
  const scores = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    let fit = 0;
    for (const c of cs) {
      const rel = (c.root - tonic + 12) % 12;
      if (MAJOR_DEGREES.some(([d, q]) => d === rel && (q === quality(c) || (q === 'maj' && rel === 7)))) fit++;
    }
    let s = fit / cs.length;
    if (cs[0].root === tonic && quality(cs[0]) === 'maj') s += 0.08;
    if (cs[cs.length - 1].root === tonic && quality(cs[cs.length - 1]) === 'maj') s += 0.05;
    scores.push({ tonic, s, fit: fit / cs.length });
  }
  scores.sort((a, b) => b.s - a.s);
  const best = scores[0];
  if (best.fit < 0.75 || best.s - scores[1].s < 0.04) return null;
  // Menor relativa si la canción empieza y termina en el vi.
  const vi = (best.tonic + 9) % 12;
  const first = cs[0];
  const last = cs[cs.length - 1];
  const minor = first.root === vi && quality(first) === 'min' && last.root === vi && quality(last) === 'min';
  const pc = minor ? vi : best.tonic;
  const flats = [5, 10, 3, 8, 1].includes(best.tonic);
  return noteName(pc, { spelling: flats ? 'flats' : 'sharps' }) + (minor ? 'm' : '');
}

// ---------------------------------------------------------------------------

/** «Marcos Witt», «Jesús Adrián Romero y Coalo Zamorano» — no «siempre te alabaré». */
function looksLikeName(s) {
  return /^[A-ZÁÉÍÓÚÑ][\wáéíóúñ.'-]*(\s+((y|&|and|de|del|la)\s+)?[A-ZÁÉÍÓÚÑ][\wáéíóúñ.'-]*){0,5}$/.test(String(s).trim());
}

function isChordPro(text) {
  return /\{\s*(t|title|start_of_\w+|so[cvb])\s*[:}]/i.test(text) || (text.match(/\[[^\]\s]{1,8}\][^\s[]/g) || []).length >= 4;
}

/**
 * Analiza el documento. Devuelve:
 * { title, artist, key, bpm, timeSig, capo, notes, source, flags, chords, sections, suggestedKey, titleGuessed }
 */
export function analyze(input, { origin = 'text', types = {} } = {}) {
  const lines = input.map((l) => (typeof l === 'string' ? { text: l } : l)).map((l, idx) => ({
    ...l,
    idx,
    text: String(l.text || '').replace(/[   ]/g, ' ').replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+$/, ''),
  }));
  const meta = { title: '', artist: '', key: '', bpm: null, timeSig: '', capo: null, notes: [] };
  const flags = [];
  const out = [];
  let titleGuessed = false;
  // Tipo de cada línea del archivo (para la vista «por línea» del importador).
  const lineTypes = lines.map((l) => (l.text.trim() ? 'lyrics' : 'blank'));
  const setType = (l, t) => l && l.idx != null && (lineTypes[l.idx] = t);

  // ChordPro ya escrito: se respeta tal cual y solo se leen sus datos.
  const whole = lines.map((l) => l.text).join('\n');
  if (isChordPro(whole)) {
    const body = [];
    for (const l of lines) {
      const d = l.text.trim().match(/^\{\s*(t|title|st|subtitle|artist|key|tempo|time|capo)\s*:\s*(.*?)\s*\}$/i);
      if (!d) {
        body.push(l.text);
        continue;
      }
      const k = d[1].toLowerCase();
      const v = d[2];
      if (k === 't' || k === 'title') meta.title = v;
      else if (k === 'artist' || k === 'st' || k === 'subtitle') meta.artist = meta.artist || v;
      else if (k === 'key') {
        const r = readKey(['', v, '']);
        if (r.ok) meta.key = r.key;
        else flags.push({ line: 0, kind: 'meta', msg: `Tono «${v}» no reconocido.` });
      } else if (k === 'tempo') {
        const n = Number(v);
        if (n >= 30 && n <= 300) meta.bpm = n;
        else flags.push({ line: 0, kind: 'meta', msg: `Tempo «${v}» no válido.` });
      } else if (k === 'time') {
        if (TIME_SIG_RE.test(v)) meta.timeSig = v;
      } else if (k === 'capo') meta.capo = Number(v) || null;
    }
    return finish(meta, body.join('\n').trim(), flags, false, []);
  }

  // 1) Datos en el encabezado y créditos.
  let headerZone = 0;
  const body = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const t = l.text.trim();
    if (!t) {
      body.push(l);
      continue;
    }
    const forced = types[l.idx];
    if (forced === 'title') {
      meta.title = t.replace(/^(?:t[ií]tulo|title)\s*[:\-–]\s*/i, '');
      setType(l, 'title');
      continue;
    }
    if (forced === 'ignore') {
      setType(l, 'ignore');
      continue;
    }
    if (forced && forced !== 'meta') {
      headerZone++;
      body.push(l);
      continue;
    }
    if (PAGE_RE.test(t)) {
      setType(l, 'ignore');
      continue;
    }
    if (CREDIT_RE.test(t)) {
      meta.notes.push(t);
      setType(l, 'meta');
      continue;
    }
    const nonEmptyBefore = headerZone;
    headerZone++;
    const tf = t.match(TITLE_FIELD);
    if (tf && !meta.title) {
      meta.title = tf[1].trim();
      setType(l, 'title');
      continue;
    }
    let af = nonEmptyBefore < 8 && t.match(ARTIST_FIELD);
    // «Por …» / «By …» sin dos puntos solo cuenta si lo que sigue parece un nombre («Por Marcos Witt»), no letra.
    if (af && /^\s*(por|by)\s/i.test(t) && !/^\s*(por|by)\s*:/i.test(t) && !looksLikeName(af[1])) af = null;
    if (af && !chordLine(t) && !meta.artist) {
      meta.artist = af[1].trim();
      setType(l, 'meta');
      continue;
    }
    if (!chordLine(t) && !sectionHeader(t) && (nonEmptyBefore < 10 || (/[:=]/.test(t) && t.length <= 60))) {
      const r = readMeta(t, meta, flags, 0);
      if (r.found) {
        setType(l, 'meta');
        // Si sobra texto en las primeras líneas, puede ser el título («Cuán grande es Él — Tono: G»).
        if (r.rest && nonEmptyBefore < 3 && !meta.title && r.rest.length <= 70) {
          meta.title = r.rest.replace(/[-–—:]+$/, '').trim();
          titleGuessed = true;
        } else if (r.rest && nonEmptyBefore >= 3) body.push({ ...l, text: r.rest });
        continue;
      }
      if (nonEmptyBefore < 8 && TIME_SIG_RE.test(t.replace(/\s/g, '')) && !meta.timeSig) {
        setType(l, 'meta');
        meta.timeSig = t.replace(/\s/g, '');
        continue;
      }
    }
    body.push(l);
  }

  // 2) Título: si el documento no lo rotula, se toma la primera línea que no sea
  //    acorde ni sección, y se marca para revisión.
  if (!meta.title) {
    let seen = 0;
    for (let i = 0; i < body.length && seen < 4; i++) {
      const t = body[i].text.trim();
      if (!t) continue;
      seen++;
      if (types[body[i].idx] || chordLine(t) || isRhythmLine(t) || sectionHeader(t) || /^\(.*\)$/.test(t)) break;
      if (t.length > 70) break;
      let title = t;
      const dash = t.match(/^(.{2,60}?)\s+[-–—]\s+(.{2,50})$/);
      if (dash && !meta.artist) {
        title = dash[1];
        meta.artist = dash[2];
      }
      meta.title = title.replace(/^["“«]|["”»]$/g, '');
      titleGuessed = true;
      setType(body[i], 'title');
      body.splice(i, 1);
      // «Por …» / «By …» en la línea siguiente.
      const nx = body.slice(i).find((b) => b.text.trim());
      if (nx && !meta.artist) {
        const am = nx.text.trim().match(/^(?:por|by|de)\s+(.{2,60})$/i);
        if (am && !chordLine(nx.text) && looksLikeName(am[1])) {
          setType(nx, 'meta');
          meta.artist = am[1];
          body.splice(body.indexOf(nx), 1);
        }
      }
      break;
    }
  }
  if (titleGuessed && meta.title) flags.push({ line: -1, kind: 'title', msg: `El título «${meta.title}» se tomó de la primera línea del documento. Confírmalo.` });

  // Encabezados repetidos en cada página del PDF.
  const titleNorm = meta.title.toLowerCase();
  const kept = body.filter((l) => !(l.pageStart && l.page > 1 && l.text.trim().toLowerCase() === titleNorm));

  // 3) Cuerpo: secciones, acordes sobre letra, indicaciones.
  let approxPositions = false;
  const emitChordOnly = (line, cl, shift = 0) => {
    const at = out.length;
    if (!cl.unknown.length) {
      let s = '';
      for (const it of cl.items) {
        const tok = it.text ?? it.chord ?? it.bar;
        if (!tok) continue;
        const col = Math.max(s.length ? s.length + 1 : 0, it.col - shift);
        s = s.padEnd(col, ' ') + tok;
      }
      out.push(s);
    } else {
      let s = '';
      for (const it of cl.items) {
        const tok = it.chord ? `[${it.chord}]` : it.unknown ? `[${it.unknown}]` : it.bar;
        if (!tok) continue;
        const col = Math.max(s.length ? s.length + 1 : 0, it.col - shift);
        s = s.padEnd(col, ' ') + tok;
      }
      out.push(s);
      flags.push({ line: at, kind: 'chord', msg: `No reconozco como acorde: ${cl.unknown.map((u) => `«${u}»`).join(', ')}. Corrígelo o bórralo.` });
    }
    flagOcrChords(line, cl, at);
  };
  const flagOcrChords = (line, cl, at) => {
    if (cl.fixed?.length) flags.push({ line: at, kind: 'ocr', msg: `Corregí lecturas del OCR: ${cl.fixed.map(([a, b]) => `«${a}» → ${b}`).join(', ')}. Compáralo con el original.` });
    if (!line.wconf) return;
    const doubtful = [];
    const fixedTo = new Set((cl.fixed || []).map((f) => f[1]));
    for (const it of cl.items) {
      if (!it.chord || fixedTo.has(it.chord)) continue;
      const low = lowConfidence(line, it.col, it.col + it.chord.length);
      if (low != null) doubtful.push(it.chord);
    }
    if (doubtful.length) flags.push({ line: at, kind: 'ocr', msg: `Acordes leídos con poca claridad: ${doubtful.map((d) => `«${d}»`).join(', ')}. Compáralos con el original.` });
  };

  for (let i = 0; i < kept.length; i++) {
    const line = kept[i];
    const t = line.text;
    const trimmed = t.trim();
    if (!trimmed) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    const forced = types[line.idx];
    if (forced === 'ignore') {
      setType(line, 'ignore');
      continue;
    }
    if (forced === 'section') {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(`[${trimmed.replace(/^[[(]|[\]):.]+$/g, '').trim()}]`);
      setType(line, 'section');
      continue;
    }
    if (forced === 'comment') {
      out.push(`{c: ${trimmed.replace(/^\(|\)$/g, '')}}`);
      setType(line, 'comment');
      continue;
    }
    // Ritmo / rasgueo («/ . . / . . . .»): se conserva tal cual, con sus columnas.
    if (forced === 'rhythm' || (!forced && isRhythmLine(t))) {
      out.push(t.replace(/\s+$/, ''));
      setType(line, 'rhythm');
      continue;
    }
    if (forced === 'lyrics') {
      out.push(trimmed);
      setType(line, 'lyrics');
      continue;
    }

    // Encabezado de sección (con o sin acordes en la misma línea).
    const h = forced === 'chords' ? null : sectionHeader(t);
    if (h) {
      setType(line, 'section');
      if (out.length && out[out.length - 1] !== '') out.push('');
      if (h.guessed) flags.push({ line: out.length, kind: 'section', msg: `«${trimmed}» parece el número de una estrofa; se tomó como ${h.label}.` });
      out.push(`[${h.label}]`);
      if (h.rep > 1) out.push(`{c: Repetir ${h.rep} veces}`);
      if (h.rest.trim()) {
        const cl = chordLine(h.rest, { ocr: Boolean(line.wconf) });
        if (cl) emitChordOnly({ ...line, text: h.rest }, cl);
        else out.push(h.rest.trim());
      }
      continue;
    }

    // Indicaciones: «(Repetir coro)», «*Solo piano», «Nota: …».
    const note = trimmed.match(/^\((.+)\)$/) || trimmed.match(/^\*\s*(.+)$/) || trimmed.match(/^(?:nota|note)\s*:\s*(.+)$/i);
    if (note && !forced && !chordLine(trimmed)) {
      setType(line, 'comment');
      out.push(`{c: ${note[1].trim()}}`);
      continue;
    }

    const cl = forced === 'chords' ? forceChordLine(t, Boolean(line.wconf)) : chordLine(t, { ocr: Boolean(line.wconf) });
    if (cl) {
      setType(line, 'chords');
      const next = kept[i + 1];
      const nt = next && next.text.trim();
      const nf = next && types[next.idx];
      const nextIsLyric = nf
        ? nf === 'lyrics'
        : nt && !chordLine(next.text) && !isRhythmLine(next.text) && !sectionHeader(next.text) && !/^\(.+\)$/.test(nt) && !CREDIT_RE.test(nt);
      if (!nextIsLyric) {
        emitChordOnly(line, cl);
        if (/\t/.test(t)) flags.push({ line: out.length - 1, kind: 'position', msg: 'Esta línea de acordes usaba tabulaciones; revisa la separación.' });
        continue;
      }
      // Acordes sobre la letra: se insertan en la sílaba que queda debajo.
      const lyricRaw = next.text;
      const lead = lyricRaw.length - lyricRaw.trimStart().length;
      const lyric = lyricRaw.trimStart();
      const lyricXs = next.xs ? next.xs.slice(lead) : null;
      const placed = [];
      for (const it of cl.items) {
        if (!it.chord && !it.unknown) continue;
        const idx = mapColumn(line, it.col, lyric, lyricXs, lead);
        placed.push({ idx, tok: `[${it.chord || it.unknown}]` });
      }
      if (!(line.xs && lyricXs) && origin === 'docx-proportional') approxPositions = true;
      const width = Math.max(lyric.length, ...placed.map((p) => p.idx));
      const padded = lyric.padEnd(width, ' ');
      let merged = '';
      let pos = 0;
      let collide = false;
      for (const p of placed) {
        const idx = Math.max(p.idx, pos);
        if (idx === pos && pos > 0 && merged.endsWith(']')) collide = true;
        merged += padded.slice(pos, idx) + p.tok;
        pos = idx;
      }
      merged += padded.slice(pos);
      const at = out.length;
      out.push(merged.replace(/\s+$/, ''));
      if (cl.unknown.length) flags.push({ line: at, kind: 'chord', msg: `No reconozco como acorde: ${cl.unknown.map((u) => `«${u}»`).join(', ')}. Corrígelo o bórralo.` });
      if (collide) flags.push({ line: at, kind: 'position', msg: 'Dos acordes quedaron sobre la misma sílaba; revisa dónde va cada uno.' });
      if (/\t/.test(t) || /\t/.test(lyricRaw)) flags.push({ line: at, kind: 'position', msg: 'El original usaba tabulaciones para alinear; revisa la posición de los acordes.' });
      flagOcrChords(line, cl, at);
      setType(next, 'lyrics');
      if (next.conf != null && next.conf < 60) flags.push({ line: at, kind: 'ocr', msg: 'Texto poco legible en el original; revisa la letra.' });
      i++;
      continue;
    }

    // Letra (puede traer acordes [entre corchetes]).
    const at = out.length;
    out.push(trimmed === t ? t : t.replace(/^\s+/, ''));
    if (line.conf != null && line.conf < 60) flags.push({ line: at, kind: 'ocr', msg: 'Texto poco legible en el original; revisa la letra.' });
  }

  if (approxPositions) flags.push({ line: -1, kind: 'position', msg: 'El documento usa una letra proporcional; la posición de los acordes puede variar una o dos letras.' });
  return finish(meta, out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), flags, titleGuessed, lineTypes);
}

function finish(meta, source, flags, titleGuessed, lineTypes = []) {
  // Títulos en MAYÚSCULAS se dejan en formato de oración («ALABARÉ» → «Alabaré»).
  if (meta.title && meta.title.length > 3 && meta.title === meta.title.toUpperCase() && /[A-ZÁÉÍÓÚÑ]{3}/.test(meta.title)) {
    const before = meta.title;
    const t = meta.title.toLowerCase();
    meta.title = t.charAt(0).toUpperCase() + t.slice(1);
    for (const f of flags) f.msg = f.msg.replace(`«${before}»`, `«${meta.title}»`);
  }
  const chords = [];
  const sections = [];
  const BR = /\[([^\]]+)\]/g;
  for (const line of source.split('\n')) {
    const hd = line.trim().match(/^\[([^\]]+)\]$/);
    if (hd && !parseChord(hd[1])) {
      sections.push(hd[1]);
      continue;
    }
    let m;
    let any = false;
    while ((m = BR.exec(line))) if (parseChord(m[1])) {
      chords.push(m[1]);
      any = true;
    }
    if (!any) {
      const cl = chordLine(line);
      if (cl && !cl.unknown.length) for (const it of cl.items) if (it.chord) chords.push(it.chord);
    }
  }
  if (!chords.length) flags.push({ line: -1, kind: 'info', msg: 'No encontré acordes en el documento. Se importó solo la letra.' });
  if (!meta.key) flags.push({ line: -1, kind: 'info', msg: 'El documento no indica la tonalidad. Elígela tú o déjala vacía.' });
  if (!meta.title) flags.push({ line: -1, kind: 'title', msg: 'No encontré el título. Escríbelo antes de guardar.' });
  const suggestedKey = meta.key ? null : suggestKey(chords);
  return {
    title: meta.title,
    artist: meta.artist,
    key: meta.key,
    bpm: meta.bpm,
    timeSig: meta.timeSig,
    capo: meta.capo,
    notes: meta.notes.join('\n'),
    source: source ? source + '\n' : '',
    flags,
    chords: [...new Set(chords)],
    sections,
    suggestedKey,
    titleGuessed,
    sectionTypes: sections.map((s) => sectionType(s)),
    lineTypes,
  };
}
