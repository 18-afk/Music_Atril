// Anotaciones vectoriales: modelo, dibujo, borrador, selección e historial.
// Coordenadas normalizadas al ANCHO de la página: x ∈ [0,1], y ∈ [0, alto/ancho].
// Así una anotación cae en el mismo lugar sin importar el tamaño de pantalla o el zoom.

export const COLORS = ['#e5484d', '#2f6fdb', '#1a1a1a', '#2e9e5b', '#d98e04', '#8e4ec6'];
export const HIGHLIGHT_COLORS = ['#ffe14d', '#7ee787', '#7cc7ff', '#ff9ecb'];
export const WIDTHS = { fine: 0.0018, medium: 0.0032, bold: 0.006 }; // fracción del ancho
export const HIGHLIGHT_WIDTH = 0.018;
export const TEXT_SIZES = { small: 0.018, medium: 0.026, large: 0.038 };

let counter = 0;
export function itemId() {
  return `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Elimina puntos casi repetidos para guardar trazos livianos. */
export function simplify(points, minDist = 0.0012) {
  if (points.length < 3) return points.slice();
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [px, py] = out[out.length - 1];
    if (Math.hypot(x - px, y - py) >= minDist) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

export function round(points) {
  return points.map(([x, y, p = 0.5]) => [+x.toFixed(5), +y.toFixed(5), +p.toFixed(2)]);
}

export function makeStroke(tool, points, { color, width }) {
  return {
    id: itemId(),
    type: tool === 'highlighter' ? 'highlighter' : 'pen',
    color,
    width: tool === 'highlighter' ? HIGHLIGHT_WIDTH : width,
    points: round(simplify(points)),
  };
}

export function makeText(x, y, text, { color, size }) {
  return { id: itemId(), type: 'text', x: +x.toFixed(5), y: +y.toFixed(5), text: String(text).slice(0, 2000), color, size };
}

export function bbox(item) {
  if (item.type === 'text') {
    const lines = item.text.split('\n');
    const w = Math.max(...lines.map((l) => l.length)) * item.size * 0.55;
    return { x0: item.x, y0: item.y, x1: item.x + Math.max(w, item.size), y1: item.y + lines.length * item.size * 1.25 };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of item.points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  const h = item.width / 2;
  return { x0: x0 - h, y0: y0 - h, x1: x1 + h, y1: y1 + h };
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** ¿El punto (x,y) toca el elemento, con tolerancia r? */
export function hits(item, x, y, r) {
  const b = bbox(item);
  if (x < b.x0 - r || x > b.x1 + r || y < b.y0 - r || y > b.y1 + r) return false;
  if (item.type === 'text') return true;
  const pts = item.points;
  const tol = r + item.width / 2;
  if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]) <= tol;
  for (let i = 1; i < pts.length; i++) {
    if (segDist(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= tol) return true;
  }
  return false;
}

/** Borrador de trazo completo: quita los elementos que toca el recorrido. */
export function erase(items, path, r) {
  return items.filter((it) => !path.some(([x, y]) => hits(it, x, y, r)));
}

export function intersects(a, b) {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}

export function selectInRect(items, rect) {
  const r = { x0: Math.min(rect.x0, rect.x1), y0: Math.min(rect.y0, rect.y1), x1: Math.max(rect.x0, rect.x1), y1: Math.max(rect.y0, rect.y1) };
  return items.filter((it) => intersects(bbox(it), r)).map((it) => it.id);
}

export function selectionBox(items, ids) {
  const sel = items.filter((it) => ids.includes(it.id));
  if (!sel.length) return null;
  const bs = sel.map(bbox);
  return { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) };
}

export function moveItems(items, ids, dx, dy) {
  return items.map((it) => {
    if (!ids.includes(it.id)) return it;
    if (it.type === 'text') return { ...it, x: +(it.x + dx).toFixed(5), y: +(it.y + dy).toFixed(5) };
    return { ...it, points: it.points.map(([x, y, p]) => [+(x + dx).toFixed(5), +(y + dy).toFixed(5), p]) };
  });
}

export function recolor(items, ids, color) {
  return items.map((it) => (ids.includes(it.id) && it.type !== 'highlighter' ? { ...it, color } : it));
}

/** Historial de deshacer/rehacer por capa de página (guarda copias del arreglo de elementos). */
export class History {
  constructor(items = [], limit = 100) {
    this.items = items;
    this.undoStack = [];
    this.redoStack = [];
    this.limit = limit;
  }
  apply(next) {
    this.undoStack.push(this.items);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.items = next;
    return next;
  }
  undo() {
    if (!this.undoStack.length) return null;
    this.redoStack.push(this.items);
    this.items = this.undoStack.pop();
    return this.items;
  }
  redo() {
    if (!this.redoStack.length) return null;
    this.undoStack.push(this.items);
    this.items = this.redoStack.pop();
    return this.items;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
}

// ---------- Dibujo en canvas ----------

function strokePath(ctx, pts, s) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
  if (pts.length === 1) {
    ctx.lineTo(pts[0][0] * s + 0.01, pts[0][1] * s);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i][0] + pts[i + 1][0]) / 2) * s;
      const my = ((pts[i][1] + pts[i + 1][1]) / 2) * s;
      ctx.quadraticCurveTo(pts[i][0] * s, pts[i][1] * s, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * s, last[1] * s);
  }
}

/** Dibuja un trazo de lápiz con grosor según la presión (segmentos de ancho variable). */
function drawPen(ctx, it, s) {
  const pts = it.points;
  ctx.strokeStyle = it.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const pressures = pts.map((p) => p[2] ?? 0.5);
  const varies = Math.max(...pressures) - Math.min(...pressures) > 0.08;
  if (!varies || pts.length < 3) {
    ctx.lineWidth = it.width * s * (0.6 + (pressures[0] ?? 0.5) * 0.8);
    strokePath(ctx, pts, s);
    ctx.stroke();
    return;
  }
  for (let i = 1; i < pts.length; i++) {
    const p = (pressures[i - 1] + pressures[i]) / 2;
    ctx.lineWidth = it.width * s * (0.6 + p * 0.8);
    ctx.beginPath();
    ctx.moveTo(pts[i - 1][0] * s, pts[i - 1][1] * s);
    ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
    ctx.stroke();
  }
}

export function drawItem(ctx, it, s) {
  ctx.save();
  if (it.type === 'highlighter') {
    ctx.globalAlpha = 0.38;
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = it.color;
    ctx.lineWidth = it.width * s;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    strokePath(ctx, it.points, s);
    ctx.stroke();
  } else if (it.type === 'pen') {
    drawPen(ctx, it, s);
  } else if (it.type === 'text') {
    ctx.fillStyle = it.color;
    ctx.font = `600 ${it.size * s}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'top';
    it.text.split('\n').forEach((line, i) => ctx.fillText(line, it.x * s, it.y * s + i * it.size * s * 1.25));
  }
  ctx.restore();
}

/** En páginas oscuras, la tinta negra se dibuja clara para que se siga viendo. */
export function forDarkPage(it) {
  return it.type !== 'highlighter' && /^#(1a1a1a|000000|111111|222222)$/i.test(it.color) ? { ...it, color: '#f2f2f2' } : it;
}

export function drawItems(ctx, items, s, dark = false) {
  for (const it of items) drawItem(ctx, dark ? forDarkPage(it) : it, s);
}
