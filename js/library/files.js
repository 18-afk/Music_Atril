// Validación de archivos: extensión + firma binaria real (magic bytes) + tamaño.
// No se confía solo en el nombre ni en el tipo MIME que reporta el navegador.

export const KIND_NAMES = {
  pdf: 'PDF',
  midi: 'MIDI',
  musicxml: 'MusicXML',
  audio: 'Audio',
  video: 'Video',
  image: 'Imagen',
  document: 'Documento',
};

const LIMITS = { pdf: 100, midi: 10, musicxml: 30, audio: 500, video: 1024, image: 40, document: 30 }; // MB

const EXT = {
  pdf: 'pdf',
  mid: 'midi', midi: 'midi',
  musicxml: 'musicxml', xml: 'musicxml', mxl: 'musicxml',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', flac: 'audio', aif: 'audio', aiff: 'audio',
  mp4: 'video', mov: 'video', webm: 'video', m4v: 'video',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image',
  docx: 'document', doc: 'document', txt: 'document', cho: 'document', chopro: 'document', chordpro: 'document',
};

export const ACCEPT = Object.keys(EXT).map((e) => '.' + e).join(',');

export class FileError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'FileError';
  }
}

const ascii = (b, from, len) => String.fromCharCode(...b.slice(from, from + len));

function sniff(b) {
  if (ascii(b, 0, 4) === '%PDF') return 'pdf';
  if (ascii(b, 0, 4) === 'MThd') return 'midi';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'audio';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image';
  if (ascii(b, 0, 4) === 'FORM' && /AIF[FC]/.test(ascii(b, 8, 4))) return 'audio';
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio';
  if (ascii(b, 0, 4) === 'OggS' || ascii(b, 0, 4) === 'fLaC') return 'audio';
  if (ascii(b, 4, 4) === 'ftyp') {
    return ascii(b, 8, 3) === 'M4A' ? 'audio' : 'av';
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'av';
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'image';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image';
  if (ascii(b, 0, 4) === 'GIF8') return 'image';
  if (ascii(b, 0, 2) === 'PK') return 'zip';
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'ole';
  return 'text';
}

export async function validateFile(file) {
  if (!file || typeof file.size !== 'number') throw new FileError('Archivo no válido.');
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  const kind = EXT[ext];
  if (!kind) throw new FileError(`Formato no permitido (.${ext}). Usa PDF, MIDI, MusicXML, audio, video, imagen o documento (Word, TXT).`);
  if (file.size === 0) throw new FileError('El archivo está vacío.');
  if (file.size > LIMITS[kind] * 1024 * 1024) throw new FileError(`${KIND_NAMES[kind]} demasiado grande (máximo ${LIMITS[kind]} MB).`);

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sig = sniff(head);
  let ok;
  if (kind === 'musicxml') {
    if (ext === 'mxl') ok = sig === 'zip';
    else {
      const text = await file.slice(0, 4096).text();
      ok = /<score-(partwise|timewise)/.test(text);
    }
  } else if (kind === 'document') {
    if (ext === 'docx') ok = sig === 'zip';
    else if (ext === 'doc') ok = sig === 'ole';
    else {
      // Texto: UTF-16 con BOM, o texto sin bytes nulos (UTF-8 / ANSI).
      const bom16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
      const sample = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
      ok = bom16 || (sig === 'text' && !sample.includes(0));
    }
  } else if (kind === 'video') ok = sig === 'av';
  else if (kind === 'audio') ok = sig === 'audio' || (sig === 'av' && ['m4a', 'aac'].includes(ext));
  else ok = sig === kind;
  if (!ok) throw new FileError(`El contenido de «${file.name}» no corresponde a un archivo ${KIND_NAMES[kind]} válido.`);
  return kind;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
