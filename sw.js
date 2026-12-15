// Service worker: guarda la app completa para que funcione sin conexión.
// Sube CACHE en cada cambio para que los dispositivos reciban la nueva versión.
const CACHE = 'music-atril-v7';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/main.js', 'js/core/db.js', 'js/core/auth.js', 'js/core/events.js', 'js/core/activity.js',
  'js/core/permissions.js', 'js/core/kv.js', 'js/core/tenancy.js', 'js/library/songs.js', 'js/library/files.js',
  'js/ui/dom.js', 'js/ui/icons.js', 'js/ui/brand.js',
  'js/views/auth.js', 'js/views/welcome.js', 'js/views/home.js', 'js/views/library.js',
  'js/views/song.js', 'js/views/team.js', 'js/views/settings.js', 'js/views/stand.js',
  'js/stand/docs.js', 'js/stand/annotations.js', 'js/stand/ink.js', 'js/stand/render.js',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'js/chords/theory.js', 'js/chords/chordpro.js', 'js/chords/charts.js', 'js/chords/render.js', 'js/chords/diagrams.js',
  'js/views/chart.js', 'vendor/chords-db/guitar.json',
  'js/rehearsal/worklet.js', 'js/rehearsal/setups.js', 'js/rehearsal/player.js', 'js/views/rehearsal.js',
  'js/views/importer.js', 'js/importer/analyze.js', 'js/importer/formats.js', 'js/importer/extract.js',
  'vendor/fflate/fflate.mjs', 'vendor/tesseract/tesseract.esm.min.js', 'vendor/tesseract/worker.min.js',
];
// Las fuentes, cmaps y wasm de PDF.js, y el motor e idiomas del OCR (~13 MB), se guardan en caché la primera vez que se usan.

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
