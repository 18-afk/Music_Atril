// Formato de cifrado (compatible con ChordPro) y su estructura musical.
//
//   [Verso 1]                      ← encabezado de sección (cualquier texto que no sea acorde)
//   [D]Señor mi [A]Dios            ← acordes dentro de la letra
//   | D  A | Bm  G |  x2           ← línea solo de acordes (compases)
//   {c: Subir intensidad}          ← indicación musical
//   {sov: Verso 1} … {eov}         ← directivas ChordPro estándar (también se aceptan)
//
// parse() devuelve secciones → líneas → segmentos {chord, text} con la posición
// de cada parte en el texto original, para poder editar desde la vista previa.

import { parseChord, formatChord, transposeKey } from './theory.js';

export const SECTION_TYPES = [
  ['intro', 'Intro', /^(intro|introducci[oó]n)\b/i],
  ['verse', 'Verso', /^(verso|verse|estrofa)\b/i],
  ['prechorus', 'Pre-coro', /^(pre-?coro|pre-?chorus|precoro)\b/i],
  ['chorus', 'Coro', /^(coro|chorus|estribillo)\b/i],
  ['bridge', 'Puente', /^(puente|bridge)\b/i],
  ['interlude', 'Interludio', /^(interludio|interlude)\b/i],
  ['instrumental', 'Instrumental', /^(instrumental|solo)\b/i],
  ['tag', 'Tag', /^(tag|etiqueta|vamp)\b/i],
  ['ending', 'Final', /^(final|outro|ending|coda|fin)\b/i],
];

const DIRECTIVE_SECTIONS = {
  sov: 'verse', start_of_verse: 'verse',
  soc: 'chorus', start_of_chorus: 'chorus',
  sob: 'bridge', start_of_bridge: 'bridge',
  sot: 'tab', start_of_tab: 'tab',
  start_of_part: 'custom', sop: 'custom',
};
const DIRECTIVE_END = /^(eov|eoc|eob|eot|eop|end_of_[a-z]+)$/;
const META = { t: 'title', title: 'title', st: 'subtitle', subtitle: 'subtitle', key: 'key', tempo: 'tempo', time: 'time', capo: 'capo', artist: 'artist' };

export function sectionType(label) {
  const l = String(label || '').trim();
  for (const [type, , re] of SECTION_TYPES) if (re.test(l)) return type;
  return 'custom';
}

const BAR_TOKEN = /^(\||\|\||\|:|:\||%|x\d+|\(x\d+\)|\/|-|\.|N\.?C\.?)$/i;

/** ¿Es una línea solo de acordes (con barras de compás, repeticiones)? */
export function isChordLine(line) {
  const toks = line.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return false;
  let chords = 0;
  for (const t of toks) {
    const bare = t.replace(/^\[|\]$/g, '');
    if (parseChord(bare)) chords++;
    else if (!BAR_TOKEN.test(t)) return false;
  }
  return chords > 0;
}

/**
 * Lee el texto del cifrado.
 * Devuelve { meta, sections: [{ type, label, start, lines: [...] }], chords: Set }
 * Línea: { kind: 'lyrics', start, segments: [{ chord, chordRaw, chordStart, chordEnd, text, textStart }] }
 *        { kind: 'chords', start, tokens: [{ chord?, text, start }] }
 *        { kind: 'comment', start, text } · { kind: 'blank' }
 */
export function parse(source) {
  const src = String(source || '').replace(/\r\n?/g, '\n');
  const meta = {};
  const sections = [];
  const used = new Set();
  let cur = null;
  const open = (type, label, start) => {
    cur = { type, label: label || defaultLabel(type), start, lines: [] };
    sections.push(cur);
  };
  const ensure = (start) => {
    if (!cur) open('none', '', start);
  };
  let offset = 0;
  for (const raw of src.split('\n')) {
    const lineStart = offset;
    offset += raw.length + 1;
    const line = raw.replace(/\s+$/, '');
    const trimmed = line.trim();

    // Directivas {clave: valor}
    const dir = trimmed.match(/^\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}$/i);
    if (dir) {
      const name = dir[1].toLowerCase();
      const value = (dir[2] || '').trim();
      if (META[name]) meta[META[name]] = value;
      else if (name === 'c' || name === 'comment' || name === 'ci' || name === 'comment_italic') {
        ensure(lineStart);
        cur.lines.push({ kind: 'comment', start: lineStart, text: value });
      } else if (DIRECTIVE_SECTIONS[name]) {
        const type = DIRECTIVE_SECTIONS[name] === 'custom' ? sectionType(value) : DIRECTIVE_SECTIONS[name];
        open(type, value || defaultLabel(type), lineStart);
      } else if (DIRECTIVE_END.test(name)) {
        cur = null;
      }
      continue;
    }

    // Encabezado de sección: "[Coro]" solo en la línea (si no es un acorde) o "Coro:".
    const head = trimmed.match(/^\[([^\]]+)\]$/);
    if (head && !parseChord(head[1])) {
      open(sectionType(head[1]), head[1].trim(), lineStart);
      continue;
    }
    const plain = trimmed.match(/^([A-Za-zÁÉÍÓÚáéíóúñÑ-]+(?:\s+\d+)?)\s*:$/);
    if (plain && sectionType(plain[1]) !== 'custom') {
      open(sectionType(plain[1]), plain[1].trim(), lineStart);
      continue;
    }

    if (!trimmed) {
      if (cur && cur.lines.length) cur.lines.push({ kind: 'blank', start: lineStart });
      continue;
    }

    ensure(lineStart);
    if (isChordLine(line)) {
      const tokens = [];
      const re = /\S+/g;
      let m;
      while ((m = re.exec(line))) {
        const bare = m[0].replace(/^\[|\]$/g, '');
        const chord = parseChord(bare);
        if (chord) used.add(bare);
        tokens.push({ text: m[0], chord: chord ? bare : null, start: lineStart + m.index });
      }
      cur.lines.push({ kind: 'chords', start: lineStart, tokens });
      continue;
    }

    // Letra con [acordes]
    const segments = [];
    const re = /\[([^\]]*)\]/g;
    let last = 0;
    let pending = null;
    let m;
    while ((m = re.exec(line))) {
      const before = line.slice(last, m.index);
      if (pending || before) segments.push({ ...(pending || { chord: null }), text: before, textStart: lineStart + last });
      const rawChord = m[1].trim();
      const ok = parseChord(rawChord);
      if (ok) used.add(rawChord);
      pending = { chord: ok ? rawChord : null, annotation: ok ? null : rawChord, chordStart: lineStart + m.index, chordEnd: lineStart + m.index + m[0].length };
      last = m.index + m[0].length;
    }
    segments.push({ ...(pending || { chord: null }), text: line.slice(last), textStart: lineStart + last });
    cur.lines.push({ kind: 'lyrics', start: lineStart, segments: segments.filter((s) => s.chord || s.annotation || s.text) });
  }
  for (const s of sections) while (s.lines.length && s.lines[s.lines.length - 1].kind === 'blank') s.lines.pop();
  return { meta, sections: sections.filter((s) => s.lines.length || s.type !== 'none'), chords: used };
}

function defaultLabel(type) {
  return SECTION_TYPES.find(([t]) => t === type)?.[1] || '';
}

/** Cambia todos los acordes del texto (para "cambiar la tonalidad" del cifrado guardado). */
export function transposeSource(source, semis, { key = '', spelling = 'auto' } = {}) {
  const opts = { semis, key, spelling, notation: 'american' };
  const lines = String(source || '').split('\n');
  return lines
    .map((line) => {
      const t = line.trim();
      if (/^\{\s*key\s*:/i.test(t)) {
        return line.replace(/(\{\s*key\s*:\s*)([^}\s]+)/i, (_, a, k) => a + transposeKey(k, semis, spelling));
      }
      if (/^\{/.test(t)) return line;
      const head = t.match(/^\[([^\]]+)\]$/);
      if (head && !parseChord(head[1])) return line;
      if (isChordLine(line)) {
        // Conserva las columnas: cada acorde queda donde estaba (o justo después del anterior).
        let out = '';
        const re = /\S+/g;
        let m;
        while ((m = re.exec(line))) {
          const bare = m[0].replace(/^\[|\]$/g, '');
          const c = parseChord(bare);
          const word = c ? m[0].replace(bare, formatChord(c, opts)) : m[0];
          const col = out.length ? Math.max(m.index, out.length + 1) : m.index;
          out = out.padEnd(col, ' ') + word;
        }
        return out;
      }
      return line.replace(/\[([^\]]*)\]/g, (all, inner) => {
        const c = parseChord(inner.trim());
        return c ? `[${formatChord(c, opts)}]` : all;
      });
    })
    .join('\n');
}

/**
 * Convierte "acordes arriba, letra abajo" (como se copia de muchas páginas)
 * al formato con [acordes] dentro de la letra.
 */
export function fromChordsOverLyrics(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    const trimmed = line.trim();
    const label = trimmed.replace(/:$/, '').replace(/^\[|\]$/g, '');
    if (trimmed && !isChordLine(line) && sectionType(label) !== 'custom' && label.split(/\s+/).length <= 3) {
      out.push(`[${label}]`);
      continue;
    }
    if (isChordLine(line) && next != null && next.trim() && !isChordLine(next) && !/^\[.*\]$/.test(next.trim())) {
      const chords = [];
      const re = /\S+/g;
      let m;
      while ((m = re.exec(line))) {
        const bare = m[0].replace(/^\[|\]$/g, '');
        if (parseChord(bare)) chords.push({ col: m.index, chord: bare });
      }
      let lyric = next.replace(/\s+$/, '');
      const width = Math.max(lyric.length, ...chords.map((c) => c.col));
      lyric = lyric.padEnd(width, ' ');
      let merged = '';
      let pos = 0;
      for (const c of chords) {
        merged += lyric.slice(pos, c.col) + `[${c.chord}]`;
        pos = c.col;
      }
      merged += lyric.slice(pos);
      out.push(merged.replace(/\s+$/, ''));
      i++;
      continue;
    }
    if (isChordLine(line)) {
      out.push(line.replace(/\s+$/, '').replace(/^\s+/, ''));
      continue;
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** Exporta como "acordes arriba, letra abajo" (texto plano, monoespaciado). */
export function toChordsOverLyrics(model, fmt = (c) => c) {
  const out = [];
  for (const s of model.sections) {
    if (s.label) out.push(`[${s.label}]`);
    for (const l of s.lines) {
      if (l.kind === 'blank') out.push('');
      else if (l.kind === 'comment') out.push(`(${l.text})`);
      else if (l.kind === 'chords') out.push(l.tokens.map((t) => (t.chord ? t.text.replace(t.chord, fmt(t.chord)) : t.text)).join(' '));
      else {
        let top = '';
        let bottom = '';
        for (const seg of l.segments) {
          const ch = seg.chord ? fmt(seg.chord) : seg.annotation ? `(${seg.annotation})` : '';
          if (ch) {
            if (top.length > bottom.length) bottom = bottom.padEnd(top.length, ' ');
            top = top.padEnd(bottom.length, ' ') + ch + ' ';
          }
          bottom += seg.text;
        }
        if (top.trim()) out.push(top.replace(/\s+$/, ''));
        out.push(bottom.replace(/\s+$/, ''));
      }
    }
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** Solo la letra (para vocalistas y proyección). */
export function toLyrics(model) {
  const out = [];
  for (const s of model.sections) {
    const lines = s.lines
      .filter((l) => l.kind === 'lyrics')
      .map((l) => l.segments.map((g) => g.text).join('').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (!lines.length) continue;
    if (s.label) out.push(`[${s.label}]`);
    out.push(...lines, '');
  }
  return out.join('\n').trim() + '\n';
}

/** Crea el texto inicial del cifrado a partir de la letra guardada en la canción. */
export function fromLyrics(lyrics) {
  const blocks = String(lyrics || '').replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/);
  if (!blocks[0]) return '[Verso 1]\n\n';
  let v = 0;
  return (
    blocks
      .map((b) => {
        const lines = b.split('\n');
        const first = lines[0].trim().replace(/:$/, '');
        if (sectionType(first) !== 'custom' && first.split(/\s+/).length <= 3) return `[${first}]\n${lines.slice(1).join('\n')}`;
        return `[Verso ${++v}]\n${b}`;
      })
      .join('\n\n') + '\n'
  );
}
