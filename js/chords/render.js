// Dibuja un cifrado como HTML (acordes sobre la letra), con transposición y notación.
import { esc } from '../ui/dom.js';
import { parseChord, formatChord } from './theory.js';

/**
 * opts: { semis, key, spelling, notation, showChords=true, editable=false, capo=0 }
 * Con editable=true cada palabra y cada acorde llevan su posición en el texto fuente.
 */
export function chartHTML(model, opts = {}) {
  const { showChords = true, editable = false } = opts;
  const fmt = (raw) => {
    const c = parseChord(raw);
    return c ? formatChord(c, opts) : raw;
  };
  let out = '';
  if (!model.sections.length) return '<p class="faint">El cifrado está vacío.</p>';
  for (const s of model.sections) {
    out += `<section class="csec csec-${s.type}">`;
    if (s.label) out += editable && s.type !== 'none' ? `<h4 class="csec-h" data-sec="${s.start}" tabindex="0">${esc(s.label)}</h4>` : `<h4 class="csec-h">${esc(s.label)}</h4>`;
    for (const l of s.lines) {
      if (l.kind === 'blank') out += '<div class="cl-gap"></div>';
      else if (l.kind === 'comment') out += `<div class="cmt">${esc(l.text)}</div>`;
      else if (l.kind === 'rhythm') {
        if (!showChords) continue;
        out += `<div class="cl cl-pre cl-rhythm">${esc(l.text.replace(/\s+$/, ''))}</div>`;
      } else if (l.kind === 'chords' && l.aligned) {
        if (!showChords) continue;
        // Columnas exactas (monoespaciado), para que coincidan con la línea de ritmo.
        let col = 0;
        out += '<div class="cl cl-pre cl-chords-pre">';
        for (const t of l.tokens) {
          const label = t.chord ? t.text.replace(t.chord, fmt(t.chord)) : t.text;
          const at = Math.max(t.col, col ? col + 1 : 0);
          out += ' '.repeat(at - col);
          out += t.chord
            ? editable
              ? `<b class="ch" data-cs="${t.start}" data-ce="${t.start + t.text.length}" data-chord="${esc(t.chord)}" data-line="1">${esc(label)}</b>`
              : `<b class="ch">${esc(label)}</b>`
            : `<span class="bar">${esc(label)}</span>`;
          col = at + label.length;
        }
        out += '</div>';
      } else if (l.kind === 'chords') {
        if (!showChords) continue;
        out += '<div class="cl cl-chords">';
        for (const t of l.tokens) {
          if (t.chord) {
            const label = t.text.replace(t.chord, fmt(t.chord));
            out += editable
              ? `<b class="ch" data-cs="${t.start}" data-ce="${t.start + t.text.length}" data-chord="${esc(t.chord)}" data-line="1">${esc(label)}</b> `
              : `<b class="ch">${esc(label)}</b> `;
          } else out += `<span class="bar">${esc(t.text)}</span> `;
        }
        out += '</div>';
      } else {
        const hasChords = showChords && l.segments.some((g) => g.chord || g.annotation);
        out += `<div class="cl${hasChords ? '' : ' cl-plain'}"${editable ? ` data-ls="${l.start}"` : ''}>`;
        // Segmentos que parten una palabra («Se[D]ñor») van juntos para que no se corten al ajustar la línea.
        let open = false;
        l.segments.forEach((g, gi) => {
          const next = l.segments[gi + 1];
          const glued = next && g.text && !/\s$/.test(g.text) && next.text && !/^\s/.test(next.text);
          if (!open && glued) {
            out += '<span class="wg">';
            open = true;
          }
          const top = g.chord ? fmt(g.chord) : g.annotation || '';
          out += '<span class="seg">';
          if (hasChords) {
            const cls = g.chord ? 'ch' : g.annotation ? 'ch ann' : 'ch nochord';
            const data = editable && (g.chord || g.annotation) ? ` data-cs="${g.chordStart}" data-ce="${g.chordEnd}" data-chord="${esc(g.chord || g.annotation)}"` : '';
            out += `<b class="${cls}"${data}>${esc(top) || '&nbsp;'}</b>`;
          }
          out += `<span class="tx">${editable ? words(g.text, g.textStart) : esc(g.text) || (hasChords ? '&nbsp;' : '')}</span>`;
          out += '</span>';
          if (open && !glued) {
            out += '</span>';
            open = false;
          }
        });
        out += '</div>';
      }
    }
    out += '</section>';
  }
  return out;
}

function words(text, start) {
  if (!text) return `<i class="w" data-off="${start}">&nbsp;</i>`;
  let out = '';
  const re = /(\s+)|([^\s]+)/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1]) out += esc(m[1]);
    else {
      // Cada letra es un punto de inserción posible (para poner el acorde en la sílaba exacta).
      out += '<i class="w">';
      for (let k = 0; k < m[2].length; k++) out += `<i data-off="${start + m.index + k}">${esc(m[2][k])}</i>`;
      out += '</i>';
    }
  }
  return out;
}

export function styleVars(style) {
  const fonts = {
    sans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, sans-serif",
    serif: "Georgia, 'Times New Roman', 'Iowan Old Style', serif",
    mono: "'SF Mono', ui-monospace, Menlo, Consolas, monospace",
  };
  return `--cfont:${fonts[style.font] || fonts.sans};--csize:${style.size}px;--cchord:${style.chordColor};--csec:${style.sectionColor};--ccols:${style.columns}`;
}

/**
 * Ajusta las líneas de columnas fijas (acordes + ritmo) que no caben a lo ancho:
 * se reduce solo esa línea (hasta 55 %) en lugar de cortarla o salirse de la pantalla.
 */
export function fitLines(root) {
  if (!root) return;
  const lines = root.querySelectorAll('.cl-pre');
  for (const l of lines) l.style.fontSize = '';
  for (const l of lines) {
    const w = l.clientWidth;
    let k = 1;
    for (let i = 0; i < 4 && w && l.scrollWidth > w + 1 && k > 0.55; i++) {
      k = Math.max(0.55, k * (w / l.scrollWidth) * 0.97);
      l.style.fontSize = `${(0.9 * k).toFixed(3)}em`; // 0.9em es el tamaño base de .cl-pre
    }
  }
}

if (typeof window !== 'undefined') {
  let t;
  window.addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(() => document.querySelectorAll('.chart').forEach(fitLines), 120);
  });
}
