// Motor de páginas del atril: PDF (PDF.js), imágenes y páginas en blanco/pautadas.
// Renderiza a mapas de bits y guarda en caché las páginas cercanas para pasar
// de página sin espera.

import { getFileBlob } from '../library/songs.js';
import { BLANK_SIZE } from './docs.js';

const PDFJS = new URL('../../vendor/pdfjs/', import.meta.url).href;
let pdfjsPromise = null;

/** Opciones de carga de PDF.js con los recursos locales (fuentes, cmaps, wasm). */
export const PDF_OPTS = {
  cMapUrl: PDFJS + 'cmaps/',
  cMapPacked: true,
  standardFontDataUrl: PDFJS + 'standard_fonts/',
  wasmUrl: PDFJS + 'wasm/',
  iccUrl: PDFJS + 'iccs/',
  isEvalSupported: false,
};

export function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS + 'pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
      return lib;
    });
  }
  return pdfjsPromise;
}

const MAX_AREA = 12e6; // límite seguro de píxeles por canvas en iPad/iPhone
const CACHE_BYTES = 220e6;

/** Dibuja una página pautada o en blanco. */
export function drawBlank(ctx, w, h, staff) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  if (!staff) return;
  ctx.strokeStyle = '#2b2b2b';
  ctx.lineWidth = Math.max(1, w / 900);
  const mx = w * 0.07;
  const top = h * 0.07;
  const usable = h * 0.86;
  const staves = 12;
  const gap = w * 0.0105; // espacio entre líneas
  const step = usable / staves;
  for (let s = 0; s < staves; s++) {
    const y0 = top + s * step + (step - gap * 4) / 2;
    for (let l = 0; l < 5; l++) {
      const y = Math.round(y0 + l * gap) + 0.5;
      ctx.beginPath();
      ctx.moveTo(mx, y);
      ctx.lineTo(w - mx, y);
      ctx.stroke();
    }
  }
}

export class DocRenderer {
  constructor(ctx, doc) {
    this.ctx = ctx;
    this.doc = doc;
    this.pdfs = new Map(); // fileId -> Promise<PDFDocumentProxy>
    this.images = new Map(); // fileId -> Promise<ImageBitmap>
    this.sizes = new Map(); // pageId -> {w,h}
    this.cache = new Map(); // key -> {bmp, bytes}
    this.cacheBytes = 0;
    this.tasks = new Map(); // canvas -> renderTask
  }

  async pdf(fileId) {
    if (!this.pdfs.has(fileId)) {
      this.pdfs.set(
        fileId,
        (async () => {
          const lib = await loadPdfJs();
          const blob = await getFileBlob(this.ctx, fileId);
          const data = new Uint8Array(await blob.arrayBuffer());
          return lib.getDocument({ data, ...PDF_OPTS }).promise;
        })()
      );
    }
    return this.pdfs.get(fileId);
  }

  async image(fileId) {
    if (!this.images.has(fileId)) {
      this.images.set(fileId, getFileBlob(this.ctx, fileId).then((b) => createImageBitmap(b)));
    }
    return this.images.get(fileId);
  }

  /** Tamaño natural de la página (puntos PDF o píxeles de imagen). */
  async size(page) {
    if (this.sizes.has(page.id)) return this.sizes.get(page.id);
    let s;
    if (page.src === 'pdf') {
      const p = await (await this.pdf(page.fileId)).getPage(page.page);
      const vp = p.getViewport({ scale: 1 });
      s = { w: vp.width, h: vp.height };
    } else if (page.src === 'image') {
      const img = await this.image(page.fileId);
      s = { w: img.width, h: img.height };
    } else {
      s = { w: page.w || BLANK_SIZE.w, h: page.h || BLANK_SIZE.h };
    }
    this.sizes.set(page.id, s);
    return s;
  }

  pixelSize(size, cssW, dpr) {
    let pw = Math.round(cssW * dpr);
    let ph = Math.round((pw * size.h) / size.w);
    if (pw * ph > MAX_AREA) {
      const k = Math.sqrt(MAX_AREA / (pw * ph));
      pw = Math.floor(pw * k);
      ph = Math.floor(ph * k);
    }
    return { pw, ph };
  }

  cacheKey(page, pw) {
    return page.src === 'pdf' ? `${page.fileId}:${page.page}:${pw}` : page.src === 'image' ? `${page.fileId}:img:${pw}` : `${page.src}:${pw}`;
  }

  remember(key, bmp, bytes) {
    this.cache.set(key, { bmp, bytes });
    this.cacheBytes += bytes;
    while (this.cacheBytes > CACHE_BYTES && this.cache.size > 2) {
      const [k, v] = this.cache.entries().next().value;
      this.cache.delete(k);
      this.cacheBytes -= v.bytes;
      v.bmp.close?.();
    }
  }

  /** Produce el mapa de bits de una página al ancho dado (usa la caché si existe). */
  async bitmap(page, cssW, dpr) {
    const size = await this.size(page);
    const { pw, ph } = this.pixelSize(size, cssW, dpr);
    const key = this.cacheKey(page, pw);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit); // LRU
      return hit.bmp;
    }
    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const g = canvas.getContext('2d');
    if (page.src === 'pdf') {
      const p = await (await this.pdf(page.fileId)).getPage(page.page);
      const vp = p.getViewport({ scale: pw / size.w });
      g.fillStyle = '#fff';
      g.fillRect(0, 0, pw, ph);
      await p.render({ canvasContext: g, viewport: vp, background: '#ffffff' }).promise;
    } else if (page.src === 'image') {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, pw, ph);
      g.drawImage(await this.image(page.fileId), 0, 0, pw, ph);
    } else {
      drawBlank(g, pw, ph, page.src === 'staff');
    }
    const bmp = 'createImageBitmap' in window ? await createImageBitmap(canvas) : canvas;
    this.remember(key, bmp, pw * ph * 4);
    return bmp;
  }

  /** Pinta la página en un canvas visible con tamaño CSS cssW × (cssW·alto/ancho). */
  async paint(page, canvas, cssW, dpr = window.devicePixelRatio || 1) {
    const size = await this.size(page);
    const cssH = (cssW * size.h) / size.w;
    const token = {};
    canvas._token = token;
    const bmp = await this.bitmap(page, cssW, dpr);
    if (canvas._token !== token) return null; // llegó otra petición más reciente
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    return { cssW, cssH };
  }

  /** Prepara en segundo plano las páginas indicadas. */
  prefetch(pages, cssW, dpr = window.devicePixelRatio || 1) {
    let chain = Promise.resolve();
    for (const p of pages) chain = chain.then(() => this.bitmap(p, cssW, dpr)).catch(() => {});
    return chain;
  }

  async pageCount(fileId) {
    return (await this.pdf(fileId)).numPages;
  }

  destroy() {
    for (const v of this.cache.values()) v.bmp.close?.();
    this.cache.clear();
    for (const p of this.pdfs.values()) p.then((d) => d.destroy()).catch(() => {});
    for (const p of this.images.values()) p.then((b) => b.close?.()).catch(() => {});
  }
}
