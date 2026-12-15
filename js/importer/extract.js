// Extracción de texto en el navegador: elige el lector según el contenido real
// del archivo y recurre al OCR cuando no hay texto (imágenes o PDF escaneados).

import { sniffFormat, decodeText, textLines, docxLines, docLines, pdfPageLines, ocrLines, ImportError } from './formats.js';
import { loadPdfJs, PDF_OPTS } from '../stand/render.js';

export { ImportError };

export const IMPORT_ACCEPT = '.pdf,.docx,.doc,.txt,.cho,.chopro,.chordpro,.png,.jpg,.jpeg,.webp';
const MAX_MB = 60;

const VENDOR = new URL('../../vendor/tesseract/', import.meta.url).href;

let ocrWorker = null;
let ocrLogger = () => {};

async function getOcr(onProgress) {
  ocrLogger = onProgress || (() => {});
  if (ocrWorker) return ocrWorker;
  const { default: Tesseract } = await import('../../vendor/tesseract/tesseract.esm.min.js');
  ocrWorker = await Tesseract.createWorker(['spa', 'eng'], 1, {
    workerPath: VENDOR + 'worker.min.js',
    corePath: VENDOR + 'core/',
    langPath: VENDOR + 'lang/',
    gzip: true,
    cacheMethod: 'none',
    logger: (m) => ocrLogger(m),
  });
  await ocrWorker.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
  return ocrWorker;
}

export async function disposeOcr() {
  if (ocrWorker) {
    await ocrWorker.terminate().catch(() => {});
    ocrWorker = null;
  }
}

/** Escala la imagen a un tamaño cómodo para el OCR (ni muy chica ni enorme). */
async function prepareImage(source) {
  const bmp = source instanceof Blob ? await createImageBitmap(source) : source;
  const w = bmp.width;
  const h = bmp.height;
  const target = Math.max(w, h) < 1400 ? 2 : Math.max(w, h) > 3600 ? 3600 / Math.max(w, h) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(w * target);
  c.height = Math.round(h * target);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

async function ocrCanvas(canvas, onProgress, label) {
  const worker = await getOcr((m) => {
    if (m.status === 'recognizing text') onProgress?.({ step: label || 'Leyendo texto (OCR)', progress: m.progress });
    else onProgress?.({ step: m.status === 'loading language traineddata' ? 'Cargando idioma del OCR' : 'Preparando OCR', progress: m.progress });
  });
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true });
  const words = [];
  for (const b of data.blocks || [])
    for (const p of b.paragraphs || [])
      for (const l of p.lines || [])
        for (const w of l.words || []) words.push({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, conf: w.confidence });
  return { lines: ocrLines(words), conf: data.confidence };
}

/**
 * Extrae las líneas del archivo.
 * Devuelve { format, method, lines, monospace, pages, warnings, preview }
 *   method: 'texto' | 'ocr' | 'mixto'
 */
export async function extract(file, { onProgress } = {}) {
  if (!file || !file.size) throw new ImportError('El archivo está vacío.');
  if (file.size > MAX_MB * 1024 * 1024) throw new ImportError(`El archivo es demasiado grande para importar (máximo ${MAX_MB} MB).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffFormat(bytes.subarray(0, 64), file.name);
  const warnings = [];
  onProgress?.({ step: 'Leyendo archivo', progress: 0 });

  if (!format) throw new ImportError('No reconozco el formato. Usa PDF, Word (.docx o .doc), TXT o una imagen (PNG o JPG).');
  if (format === 'rtf') throw new ImportError('Los archivos .rtf no están soportados todavía. Guárdalo como .docx, PDF o TXT.');

  if (format === 'txt') return { format, method: 'texto', lines: textLines(decodeText(bytes)), monospace: true, warnings };
  if (format === 'docx') {
    const r = docxLines(bytes);
    if (!r.monospace && r.lines.some((l) => l.text.trim())) warnings.push('proportional');
    return { format, method: 'texto', lines: r.lines, monospace: r.monospace, fonts: r.fonts, warnings };
  }
  if (format === 'doc') return { format, method: 'texto', lines: docLines(bytes), monospace: false, warnings: ['proportional'] };

  if (format === 'image') {
    onProgress?.({ step: 'Preparando imagen', progress: 0 });
    const canvas = await prepareImage(file);
    const r = await ocrCanvas(canvas, onProgress);
    if (!r.lines.length) throw new ImportError('No encontré texto en la imagen. Prueba con una foto más nítida y de frente.');
    return { format, method: 'ocr', lines: r.lines, monospace: false, ocrConfidence: r.conf, warnings };
  }

  // PDF: texto incrustado y, por página, OCR si la página es una imagen escaneada.
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: bytes.slice(), ...PDF_OPTS });
  const doc = await task.promise;
  const lines = [];
  let usedOcr = 0;
  let usedText = 0;
  const confs = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      onProgress?.({ step: `Leyendo página ${p} de ${doc.numPages}`, progress: (p - 1) / doc.numPages });
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = tc.items
        .filter((i) => 'str' in i)
        .map((i) => {
          // Coordenadas de pantalla (y hacia abajo), para que funcione con páginas rotadas.
          const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
          return { str: i.str, x, y: -y, w: i.width, h: Math.hypot(i.transform[2], i.transform[3]) || i.height || 10 };
        });
      const chars = items.reduce((n, i) => n + i.str.trim().length, 0);
      let pageLines;
      if (chars >= 15) {
        pageLines = pdfPageLines(items, vp.width);
        usedText++;
      } else {
        const scale = Math.min(3, 2600 / Math.max(vp.width, vp.height));
        const v2 = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(v2.width);
        canvas.height = Math.round(v2.height);
        const g = canvas.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: g, viewport: v2, canvas }).promise;
        const r = await ocrCanvas(canvas, onProgress, `OCR de la página ${p} de ${doc.numPages}`);
        pageLines = r.lines;
        confs.push(r.conf);
        usedOcr++;
      }
      if (p > 1) lines.push({ text: '' });
      pageLines.forEach((l, k) => lines.push({ ...l, page: p, pageStart: k === 0 }));
      page.cleanup();
    }
  } finally {
    task.destroy();
  }
  if (!lines.some((l) => l.text.trim())) throw new ImportError('No encontré texto en el PDF.');
  return {
    format,
    method: usedOcr && usedText ? 'mixto' : usedOcr ? 'ocr' : 'texto',
    lines,
    monospace: false,
    pages: doc.numPages || null,
    ocrConfidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null,
    warnings,
  };
}
