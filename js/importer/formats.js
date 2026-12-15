// Lectura de texto según el formato del archivo. Todo aquí es código puro
// (sin DOM) para poder probarlo en Node: TXT, DOCX, DOC (Word 97–2003),
// reconstrucción de líneas de PDF a partir de sus fragmentos de texto y
// reconstrucción de líneas del OCR a partir de las palabras reconocidas.

import { unzipSync, strFromU8 } from '../../vendor/fflate/fflate.mjs';

export class ImportError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'ImportError';
  }
}

const TAB = 8;
export function expandTabs(s) {
  let out = '';
  for (const ch of s) out += ch === '\t' ? ' '.repeat(TAB - (out.length % TAB)) : ch;
  return out;
}

/** Detecta el formato por su contenido real (no por la extensión). */
export function sniffFormat(b, name = '') {
  const ext = String(name).split('.').pop().toLowerCase();
  const asc = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (asc(0, 4) === '%PDF') return 'pdf';
  if (b[0] === 0x89 && asc(1, 3) === 'PNG') return 'image';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image';
  if (asc(0, 4) === 'RIFF' && asc(8, 4) === 'WEBP') return 'image';
  if (asc(0, 2) === 'PK') return 'docx';
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'doc';
  if (asc(0, 5) === '{\\rtf') return 'rtf';
  if (['txt', 'cho', 'chopro', 'chordpro', 'crd', 'pro', 'text'].includes(ext) || isProbablyText(b)) return 'txt';
  return null;
}

function isProbablyText(b) {
  const n = Math.min(b.length, 4096);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const c = b[i];
    if (c === 0 && !(b[0] === 0xff || b[0] === 0xfe)) return false;
    if (c < 9 || (c > 13 && c < 32 && c !== 27)) bad++;
  }
  return bad / Math.max(1, n) < 0.02;
}

// ---------------------------------------------------------------------------
// TXT

export function decodeText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, '');
  } catch {
    // Archivos guardados en Windows con acentos (ANSI).
    return new TextDecoder('windows-1252').decode(b);
  }
}

export function textLines(text) {
  return text.replace(/\r\n?/g, '\n').split('\n').map((t) => ({ text: expandTabs(t) }));
}

// ---------------------------------------------------------------------------
// DOCX (Word 2007+): ZIP con word/document.xml

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));

const MONO = /courier|consolas|mono|lucida console|menlo|monaco|andale|fixedsys|inconsolata|source code|fira code|jetbrains|roboto mono|cascadia/i;

export function docxLines(bytes) {
  let files;
  try {
    files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { filter: (f) => f.name === 'word/document.xml' || f.name === 'word/styles.xml' });
  } catch {
    throw new ImportError('El archivo .docx está dañado o no es un documento de Word.');
  }
  const xmlBytes = files['word/document.xml'];
  if (!xmlBytes) throw new ImportError('El archivo no contiene un documento de Word (word/document.xml).');
  const xml = strFromU8(xmlBytes);
  const styles = files['word/styles.xml'] ? strFromU8(files['word/styles.xml']) : '';
  const lines = [];
  let cur = '';
  let inPara = false;
  let tabs = false;
  const re = /<w:p[\s>]|<w:p\/>|<\/w:p>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>|<w:cr\/>|<w:delText[^>]*>[^<]*<\/w:delText>|<w:noBreakHyphen\/>/g;
  let m;
  while ((m = re.exec(xml))) {
    const tok = m[0];
    if (tok.startsWith('<w:p') && !tok.startsWith('<w:pPr')) {
      if (tok === '<w:p/>') {
        lines.push({ text: '' });
        continue;
      }
      if (inPara) lines.push({ text: expandTabs(cur), tabs });
      cur = '';
      tabs = false;
      inPara = true;
    } else if (tok === '</w:p>') {
      lines.push({ text: expandTabs(cur), tabs });
      cur = '';
      tabs = false;
      inPara = false;
    } else if (tok.startsWith('<w:t')) cur += unxml(m[1]);
    else if (tok === '<w:tab/>') {
      cur += '\t';
      tabs = true;
    } else if (tok.startsWith('<w:br') || tok === '<w:cr/>') {
      if (/w:type="page"/.test(tok)) continue;
      lines.push({ text: expandTabs(cur), tabs });
      cur = '';
    } else if (tok === '<w:noBreakHyphen/>') cur += '-';
  }
  if (cur) lines.push({ text: expandTabs(cur), tabs });
  let fonts = [...xml.matchAll(/w:ascii="([^"]+)"/g)].map((x) => x[1]);
  if (!fonts.length) fonts = [...styles.matchAll(/w:ascii="([^"]+)"/g)].map((x) => x[1]).slice(0, 1);
  const mono = fonts.length > 0 && fonts.every((f) => MONO.test(f));
  return { lines, monospace: mono, fonts: [...new Set(fonts)] };
}

// ---------------------------------------------------------------------------
// DOC (Word 97–2003): archivo compuesto OLE (CFB) + tabla de piezas.

function cfbRead(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o) => dv.getUint16(o, true);
  const u32 = (o) => dv.getUint32(o, true);
  if (u32(0) !== 0xe011cfd0 || u32(4) !== 0xe11ab1a1) throw new ImportError('No es un archivo de Word 97–2003 válido.');
  const secSize = 1 << u16(0x1e);
  const miniSize = 1 << u16(0x20);
  const nFat = u32(0x2c);
  const dirStart = u32(0x30);
  const miniCutoff = u32(0x38);
  const miniFatStart = u32(0x3c);
  let difatNext = u32(0x44);
  const sec = (i) => 512 + i * secSize;
  // Sectores de la FAT (DIFAT).
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(u32(0x4c + i * 4));
  let guard = 0;
  while (fatSecs.length < nFat && difatNext < 0xfffffffa && guard++ < 10000) {
    const o = sec(difatNext);
    for (let i = 0; i < secSize / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(u32(o + i * 4));
    difatNext = u32(o + secSize - 4);
  }
  const fat = new Uint32Array(fatSecs.length * (secSize / 4));
  fatSecs.forEach((s, k) => {
    for (let i = 0; i < secSize / 4; i++) fat[k * (secSize / 4) + i] = u32(sec(s) + i * 4);
  });
  const chain = (start, table) => {
    const out = [];
    let s = start;
    let n = 0;
    while (s < 0xfffffffa && n++ < table.length + 1) {
      out.push(s);
      s = table[s];
    }
    return out;
  };
  const readChain = (start, size) => {
    const parts = chain(start, fat);
    const out = new Uint8Array(parts.length * secSize);
    parts.forEach((s, i) => out.set(b.subarray(sec(s), sec(s) + secSize), i * secSize));
    return size != null ? out.subarray(0, size) : out;
  };
  const dir = readChain(dirStart);
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = ddv.getUint16(o + 64, true);
    let name = '';
    for (let i = 0; i < Math.max(0, nameLen / 2 - 1); i++) name += String.fromCharCode(ddv.getUint16(o + i * 2, true));
    entries.push({ name, type: dir[o + 66], start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true) });
  }
  const root = entries[0];
  let mini = null;
  let miniFat = null;
  const stream = (name) => {
    const e = entries.find((x) => x.name === name && x.type === 2);
    if (!e) return null;
    if (e.size >= miniCutoff) return readChain(e.start, e.size);
    if (!mini) {
      mini = readChain(root.start, root.size);
      const mf = readChain(miniFatStart);
      miniFat = new Uint32Array(mf.buffer, mf.byteOffset, mf.length >> 2);
    }
    const parts = chain(e.start, miniFat);
    const out = new Uint8Array(parts.length * miniSize);
    parts.forEach((s, i) => out.set(mini.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
    return out.subarray(0, e.size);
  };
  return { stream };
}

export function docLines(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const cfb = cfbRead(b);
  const wd = cfb.stream('WordDocument');
  if (!wd) throw new ImportError('El archivo .doc no contiene texto de Word.');
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  if (dv.getUint16(0, true) !== 0xa5ec) throw new ImportError('Versión de Word no compatible (anterior a Word 97). Guárdalo como .docx o PDF.');
  const flags = dv.getUint16(0x0a, true);
  if (flags & 0x0100) throw new ImportError('El documento está protegido con contraseña.');
  const table = cfb.stream(flags & 0x0200 ? '1Table' : '0Table');
  if (!table) throw new ImportError('El archivo .doc está incompleto (falta la tabla).');
  // FibRgFcLcb97: fcClx / lcbClx están en 0x01A2 / 0x01A6.
  const fcClx = dv.getUint32(0x01a2, true);
  const lcbClx = dv.getUint32(0x01a6, true);
  const tdv = new DataView(table.buffer, table.byteOffset, table.byteLength);
  let p = fcClx;
  const end = fcClx + lcbClx;
  while (p < end && table[p] === 0x01) p += 3 + tdv.getUint16(p + 1, true); // Prc
  if (table[p] !== 0x02) throw new ImportError('No pude leer la estructura del .doc. Guárdalo como .docx o PDF.');
  const lcb = tdv.getUint32(p + 1, true);
  const plc = p + 5;
  const n = (lcb - 4) / 12;
  let text = '';
  for (let i = 0; i < n; i++) {
    const cp0 = tdv.getUint32(plc + i * 4, true);
    const cp1 = tdv.getUint32(plc + (i + 1) * 4, true);
    const pcd = plc + (n + 1) * 4 + i * 8;
    const fcRaw = tdv.getUint32(pcd + 2, true);
    const compressed = (fcRaw & 0x40000000) !== 0;
    const fc = fcRaw & 0x3fffffff;
    const len = cp1 - cp0;
    if (compressed) {
      const start = fc / 2;
      text += new TextDecoder('windows-1252').decode(wd.subarray(start, start + len));
    } else {
      text += new TextDecoder('utf-16le').decode(wd.subarray(fc, fc + len * 2));
    }
  }
  // Solo el texto principal (ccpText) — se omiten encabezados, notas al pie, etc.
  const ccpText = dv.getUint32(0x004c, true);
  if (ccpText > 0 && ccpText <= text.length) text = text.slice(0, ccpText);
  // Campos: \x13 código \x14 resultado \x15 → se conserva el resultado.
  text = text.replace(/\x13[^\x13\x14\x15]*\x14/g, '').replace(/\x13[^\x13\x15]*\x15/g, '').replace(/[\x14\x15]/g, '');
  text = text.replace(/\x07/g, '\t').replace(/[\x0b\x0c]/g, '\r').replace(/[\x01-\x08\x0e-\x1f]/g, '');
  return text.split('\r').map((t) => ({ text: expandTabs(t), tabs: t.includes('\t') }));
}

// ---------------------------------------------------------------------------
// PDF: fragmentos de texto { str, x, y, w, h } → líneas con la x de cada letra.

function buildLine(items, left = null, colW = null) {
  items.sort((a, b) => a.x - b.x);
  let text = '';
  const xs = [];
  // Sangría respecto al margen: conserva las columnas entre líneas (acordes sobre una línea de ritmo).
  if (left != null && colW) {
    const first = items.find((it) => it.str.trim());
    const n = first ? Math.max(0, Math.round((first.x + (first.str.length - first.str.trimStart().length) * (first.w / (first.str.length || 1)) - left) / colW)) : 0;
    for (let k = 0; k < n; k++) {
      text += ' ';
      xs.push(left + k * colW);
    }
  }
  let prevEnd = null;
  let cw = null;
  for (const it of items) {
    const s = it.str.replace(/\s+$/, '');
    const lead = it.str.length - it.str.trimStart().length;
    const len = it.str.length || 1;
    const w = it.w / len;
    cw = cw || w;
    const sx = it.x + lead * w;
    const body = s.trimStart();
    if (!body) continue;
    if (prevEnd != null) {
      const gap = sx - prevEnd;
      const spaceW = Math.max(1, (cw + w) / 2);
      const spaces = gap > spaceW * 0.3 ? Math.max(1, Math.round(gap / spaceW)) : 0;
      for (let k = 0; k < spaces; k++) {
        text += ' ';
        xs.push(prevEnd + (gap * (k + 0.5)) / spaces);
      }
    }
    for (let k = 0; k < body.length; k++) {
      text += body[k];
      xs.push(sx + k * w);
    }
    prevEnd = sx + body.length * w;
    cw = w;
  }
  return { text, xs };
}

/**
 * Agrupa los fragmentos de una página en líneas (de arriba hacia abajo).
 * Detecta páginas a dos columnas y las lee una columna después de la otra.
 */
export function pdfPageLines(items, pageWidth) {
  const its = items.filter((i) => i.str && i.str.trim());
  if (!its.length) return [];
  const rows = [];
  for (const it of [...its].sort((a, b) => b.y - a.y)) {
    const tol = Math.max(2, it.h * 0.45);
    const row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, h: it.h, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y);

  // ¿Dos columnas? Buscar un canal vertical vacío cerca del centro.
  let gutter = null;
  if (pageWidth && rows.length >= 8) {
    const B = 100;
    const cover = new Array(B).fill(0);
    for (const r of rows) {
      const hit = new Array(B).fill(false);
      for (const it of r.items) {
        const a = Math.max(0, Math.floor((it.x / pageWidth) * B));
        const z = Math.min(B - 1, Math.floor(((it.x + it.w) / pageWidth) * B));
        for (let k = a; k <= z; k++) hit[k] = true;
      }
      hit.forEach((h, k) => h && cover[k]++);
    }
    let best = null;
    for (let k = 35; k <= 65; k++) if (cover[k] <= rows.length * 0.04 && (best == null || cover[k] < cover[best])) best = k;
    if (best != null) {
      const gx = ((best + 0.5) / B) * pageWidth;
      const both = rows.filter((r) => r.items.some((i) => i.x + i.w < gx) && r.items.some((i) => i.x > gx)).length;
      const right = rows.filter((r) => r.items.some((i) => i.x > gx)).length;
      if (right >= rows.length * 0.25 && both >= 3) gutter = gx;
    }
  }
  const toLines = (rs) => {
    const all = rs.flatMap((r) => r.items);
    const left = Math.min(...all.map((i) => i.x));
    const ws = all.filter((i) => i.str.trim().length >= 2).map((i) => i.w / i.str.length).sort((a, b) => a - b);
    const colW = ws[Math.floor(ws.length / 2)] || 6;
    return rs.map((r) => buildLine(r.items, left, colW)).filter((l) => l.text.trim());
  };
  if (gutter == null) return withBlanks(rows, toLines(rows));
  const left = rows.map((r) => ({ ...r, items: r.items.filter((i) => i.x < gutter) })).filter((r) => r.items.length);
  const right = rows.map((r) => ({ ...r, items: r.items.filter((i) => i.x >= gutter) })).filter((r) => r.items.length);
  return [...withBlanks(left, toLines(left)), { text: '' }, ...withBlanks(right, toLines(right))];
}

/** Inserta líneas vacías donde hay un salto vertical grande (entre estrofas). */
function withBlanks(rows, lines) {
  const out = [];
  const gaps = [];
  for (let i = 1; i < rows.length; i++) gaps.push(rows[i - 1].y - rows[i].y);
  const sorted = [...gaps].sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length / 2)] || 12;
  rows.forEach((r, i) => {
    if (i > 0 && rows[i - 1].y - r.y > typical * 1.7) out.push({ text: '' });
    if (lines[i]) out.push(lines[i]);
  });
  return out;
}

// ---------------------------------------------------------------------------
// OCR: palabras { text, x0, x1, y0, y1, conf } → líneas con columnas reales.

export function ocrLines(words) {
  const ws = words.filter((w) => w.text && w.text.trim());
  if (!ws.length) return [];
  const rows = [];
  for (const w of [...ws].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2)) {
    const cy = (w.y0 + w.y1) / 2;
    const h = w.y1 - w.y0;
    const row = rows.find((r) => Math.abs(r.cy - cy) < Math.max(h, r.h) * 0.5);
    if (row) {
      row.words.push(w);
      row.cy = (row.cy * (row.words.length - 1) + cy) / row.words.length;
    } else rows.push({ cy, h, words: [w] });
  }
  rows.sort((a, b) => a.cy - b.cy);
  // Ancho de letra típico de todo el documento (para convertir distancias en espacios).
  const cws = ws.filter((w) => w.text.length >= 3).map((w) => (w.x1 - w.x0) / w.text.length).sort((a, b) => a - b);
  const cw = cws[Math.floor(cws.length / 2)] || 10;
  const hs = rows.map((r) => r.h).sort((a, b) => a - b);
  const typicalGap = (() => {
    const g = [];
    for (let i = 1; i < rows.length; i++) g.push(rows[i].cy - rows[i - 1].cy);
    g.sort((a, b) => a - b);
    return g[Math.floor(g.length / 2)] || hs[Math.floor(hs.length / 2)] * 1.5 || 20;
  })();
  const out = [];
  const left = Math.min(...ws.map((w) => w.x0));
  rows.forEach((r, ri) => {
    if (ri > 0 && r.cy - rows[ri - 1].cy > typicalGap * 1.7) out.push({ text: '' });
    r.words.sort((a, b) => a.x0 - b.x0);
    let text = '';
    const xs = [];
    const indent = Math.max(0, Math.round((r.words[0].x0 - left) / cw));
    for (let k = 0; k < indent; k++) {
      text += ' ';
      xs.push(left + k * cw);
    }
    const wconf = [];
    let confSum = 0;
    let confN = 0;
    let prevEnd = null;
    for (const w of r.words) {
      const t = w.text.trim();
      if (prevEnd != null) {
        const n = Math.max(1, Math.round((w.x0 - prevEnd) / cw));
        for (let k = 0; k < n; k++) {
          text += ' ';
          xs.push(prevEnd + ((w.x0 - prevEnd) * (k + 0.5)) / n);
        }
      }
      const start = text.length;
      const ww = (w.x1 - w.x0) / t.length;
      for (let k = 0; k < t.length; k++) {
        text += t[k];
        xs.push(w.x0 + k * ww);
      }
      wconf.push({ start, end: text.length, conf: w.conf });
      confSum += w.conf * t.length;
      confN += t.length;
      prevEnd = w.x1;
    }
    out.push({ text, xs, wconf, conf: confN ? confSum / confN : null });
  });
  return out;
}
