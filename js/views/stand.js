// Music Stand: lista de documentos y lector a pantalla completa con anotaciones.
import * as docs from '../stand/docs.js';
import * as annotations from '../stand/annotations.js';
import * as ink from '../stand/ink.js';
import { DocRenderer } from '../stand/render.js';
import * as lib from '../library/songs.js';
import { listAll as listCharts } from '../chords/charts.js';
import * as db from '../core/db.js';
import { can, LEVEL } from '../core/permissions.js';
import { html, ic, mount, $, $$, modal, confirmDialog, formData, toast, showError, esc } from '../ui/dom.js';
import { go } from '../main.js';

// sessionStorage también puede lanzar SecurityError en Safari con el almacenamiento bloqueado.
const ssMem = new Map();
const ss = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return ssMem.get(k) ?? null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { ssMem.set(k, String(v)); } },
  del: (k) => { try { sessionStorage.removeItem(k); } catch { ssMem.delete(k); } },
};

const pref = {
  get: (k, d) => {
    try {
      return localStorage.getItem('ma.stand.' + k) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem('ma.stand.' + k, v);
    } catch {}
  },
};

// =====================================================================
// Lista de documentos
// =====================================================================

export async function standListView(el, _p, { ctx }) {
  const list = await docs.listDocs(ctx);
  // Los cifrados también se abren en el atril.
  if (can(ctx.membership, ctx.church, 'library', LEVEL.view)) {
    for (const c of await listCharts(ctx)) {
      const song = await db.get('songs', c.songId);
      const arr = await db.get('arrangements', c.arrangementId);
      list.push({ id: c.id, chart: true, name: `Cifrado ${c.instrument || 'general'}${arr && arr.name !== 'Original' ? ` · ${arr.name}` : ''}`, songTitle: song?.title || '', songKey: arr?.key || c.key, kind: 'chart' });
    }
    list.sort((a, b) => a.songTitle.localeCompare(b.songTitle, 'es') || a.name.localeCompare(b.name, 'es'));
  }
  const canImport = can(ctx.membership, ctx.church, 'library', LEVEL.edit);
  const canOrganize = can(ctx.membership, ctx.church, 'stand', LEVEL.edit);
  let q = '';

  mount(
    el,
    html`<div class="page-head">
      <div><h1>Music Stand</h1><p>Partituras, cifrados y letras en PDF o imagen, listos para el atril.</p></div>
      ${canImport ? html`<button class="btn primary" id="import">${ic('upload', 16)}Importar documento</button>` : ''}
    </div>
    <div class="lib-tools"><label class="search">${ic('search', 16)}<input class="input" id="q" type="search" placeholder="Buscar documento o canción"></label></div>
    <section class="card" id="docs"></section>`
  );

  const paint = () => {
    const nq = lib.normalizeText(q);
    const rows = list.filter((d) => !nq || lib.normalizeText(`${d.name} ${d.songTitle}`).includes(nq));
    const box = $('#docs', el);
    if (!rows.length) {
      mount(
        box,
        html`<div class="empty">${ic('book-open', 28)}${
          list.length ? 'Ningún documento coincide.' : canImport ? 'Importa un PDF o una imagen de una partitura para verla en el atril.' : 'Todavía no hay documentos.'
        }</div>`
      );
      return;
    }
    mount(
      box,
      html`<ul class="list">${rows.map(
        (d) => html`<li>
          <a class="li-link" href="${d.chart ? `#/cifrado/${d.id}` : `#/atril/${d.id}`}">
            <span class="doc-ic">${ic(d.chart ? 'music-4' : d.kind === 'image' ? 'image' : 'book-open', 18)}</span>
            <span class="grow"><div class="ellipsis" style="font-weight:600">${d.name}${d.duplicatedFrom ? html` <span class="tag">copia</span>` : ''}</div>
              <div class="faint small ellipsis">${d.songTitle}${d.pages ? ` · ${d.pages.length} pág.` : ''}</div></span>
            ${d.songKey ? html`<span class="key-badge hide-sm">${d.songKey}</span>` : ''}
          </a>
          ${canOrganize && !d.chart && !docs.isDefaultDoc(d.id) ? html`<button class="btn icon ghost sm danger" data-del="${d.id}" aria-label="Eliminar copia">${ic('trash-2', 16)}</button>` : ''}
        </li>`
      )}</ul>`
    );
    $$('[data-del]', box).forEach(
      (b) =>
        (b.onclick = async () => {
          const d = list.find((x) => x.id === b.dataset.del);
          if (!(await confirmDialog('Eliminar copia', `Se eliminará «${d.name}» y sus anotaciones. El archivo original queda en la biblioteca.`))) return;
          try {
            await docs.deleteDoc(ctx, d.id);
            standListView(el, _p, { ctx });
          } catch (e) {
            showError(e);
          }
        })
    );
  };
  $('#q', el).addEventListener('input', (e) => {
    q = e.target.value;
    paint();
  });
  paint();

  const imp = $('#import', el);
  if (imp) imp.onclick = () => importDialog(ctx);
}

async function importDialog(ctx) {
  const songs = await lib.listSongs(ctx);
  const result = await modal({
    title: 'Importar al atril',
    submit: 'Importar',
    body: html`<div class="stack">
      <label class="field"><span>Archivo PDF o imagen</span><input class="input" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp" style="padding-top:8px"></label>
      <label class="field"><span>Canción</span><select class="input" name="songId">
        <option value="__new">+ Crear canción nueva</option>
        ${songs.map((s) => html`<option value="${s.id}">${s.title}</option>`)}
      </select></label>
      <label class="field" id="newtitle"><span>Nombre de la canción nueva</span><input class="input" name="title" placeholder="Se usa el nombre del archivo si lo dejas vacío"></label>
    </div>`,
    onOpen: (f) => {
      const sync = () => ($('#newtitle', f).style.display = f.elements.songId.value === '__new' ? '' : 'none');
      f.elements.songId.onchange = sync;
      if (songs.length) f.elements.songId.value = songs[0].id;
      sync();
    },
    onSubmit: async (f) => {
      const file = f.elements.file.files[0];
      if (!file) throw new Error('Elige un archivo.');
      let songId = f.elements.songId.value;
      if (songId === '__new') {
        const title = f.elements.title.value.trim() || file.name.replace(/\.[^.]+$/, '');
        songId = (await lib.createSong(ctx, { title })).id;
      }
      const meta = await lib.addFile(ctx, songId, file);
      if (meta.kind !== 'pdf' && meta.kind !== 'image') {
        await lib.deleteFile(ctx, meta.id);
        throw new Error('El atril abre PDF o imágenes.');
      }
      return meta;
    },
  });
  if (result) go(`/atril/${docs.defaultDocId(result.id)}`);
}

// =====================================================================
// Lector
// =====================================================================

let active = null; // lector abierto (para limpiar al salir)

export function closeStand() {
  active?.destroy();
}

export async function standView(root, [docId, query = ''], { ctx }) {
  active?.destroy();
  const mirror = /(^|&)espejo/.test(query);
  const viewer = new StandViewer(root, ctx, decodeURIComponent(docId), { mirror });
  active = viewer;
  await viewer.open();
}

const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']);
const PREV_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);

class StandViewer {
  constructor(root, ctx, docId, { mirror }) {
    this.root = root;
    this.ctx = ctx;
    this.docId = docId;
    this.mirror = mirror;
    this.layoutPref = pref.get('layout', 'auto'); // auto | single | double | scroll
    this.colorMode = pref.get('color', 'normal'); // normal | dark | invert | sepia
    this.zoom = 1;
    this.index = 0;
    this.annotate = false;
    this.tool = 'pen';
    this.color = ink.COLORS[0];
    this.hlColor = ink.HIGHLIGHT_COLORS[0];
    this.width = 'medium';
    this.textSize = 'medium';
    this.layer = 'personal';
    this.show = { personal: true, shared: true };
    this.histories = new Map();
    this.saveTimers = new Map();
    this.selection = { pageId: null, ids: [] };
    this.activePageId = null;
    this.penSeen = pref.get('pen', '') === '1';
    this.sheets = [];
    this.cleanup = [];
    this.channel = 'BroadcastChannel' in window ? new BroadcastChannel('ma-stand') : null;
  }

  destroy() {
    this.flushSaves();
    this.cleanup.forEach((f) => f());
    this.renderer?.destroy();
    this.channel?.close();
    this.observer?.disconnect();
    if (active === this) active = null;
  }

  // ---------- Carga ----------

  async open() {
    mount(this.root, html`<div class="stand loading"><div class="stand-msg">${ic('book-open', 28)}<div>Abriendo…</div></div></div>`);
    try {
      let doc = await docs.getDoc(this.ctx, this.docId);
      this.renderer = new DocRenderer(this.ctx, doc);
      if (!doc.stored && doc.pages[0]?.src === 'pdf') {
        const n = await this.renderer.pageCount(doc.fileId);
        doc = await docs.getDoc(this.ctx, this.docId, n);
      }
      this.doc = doc;
      this.renderer.doc = doc;
      this.pages = doc.pages;
      this.anns = await annotations.loadForDoc(this.ctx, doc.id);
      this.canShared = annotations.canEditShared(this.ctx);
      this.canOrganize = can(this.ctx.membership, this.ctx.church, 'stand', LEVEL.edit);
      this.allDocs = this.mirror ? [] : await docs.listDocs(this.ctx);
      const saved = Number(pref.get(`pos.${doc.id}`, 0));
      const startAt = Number(ss.get('ma.stand.start') ?? NaN);
      ss.del('ma.stand.start');
      this.index = Math.max(0, Math.min(this.pages.length - 1, Number.isFinite(startAt) ? (startAt < 0 ? this.pages.length - 1 : startAt) : saved || 0));
      await Promise.all(this.pages.map((p) => this.renderer.size(p).catch(() => null)));
      this.build();
      this.bind();
      await this.layout();
    } catch (e) {
      console.error(e);
      mount(
        this.root,
        html`<div class="stand"><div class="stand-msg">${ic('circle-alert', 28)}<div>${e.message}</div><a class="btn" href="#/atril">Volver</a></div></div>`
      );
    }
  }

  // ---------- Estructura ----------

  build() {
    const d = this.doc;
    const fs = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    mount(
      this.root,
      html`<div class="stand ${this.mirror ? 'mirror chrome-off' : ''}" data-color="${this.colorMode}">
        <header class="stand-bar">
          <a class="btn icon ghost" href="#/atril" aria-label="Salir del atril">${ic('chevron-left', 20)}</a>
          <button class="stand-title" id="docs-btn"><b class="ellipsis">${d.name}</b><span class="faint small ellipsis">${d.songTitle || ''}</span></button>
          <div class="stand-tools">
            <button class="btn icon ghost" id="annotate" aria-label="Anotar" title="Anotar">${ic('pen-line')}</button>
            <button class="btn icon ghost" id="layout" aria-label="Vista" title="Vista">${ic('columns-2')}</button>
            <button class="btn icon ghost" id="color" aria-label="Color de página" title="Color de página">${ic('contrast')}</button>
            <button class="btn icon ghost hide-xs" id="zout" aria-label="Alejar">${ic('zoom-out')}</button>
            <button class="btn icon ghost hide-xs" id="zin" aria-label="Acercar">${ic('zoom-in')}</button>
            <button class="btn icon ghost" id="more" aria-label="Más opciones">${ic('ellipsis')}</button>
            ${fs ? html`<button class="btn icon ghost" id="fs" aria-label="Pantalla completa">${ic('maximize')}</button>` : ''}
          </div>
        </header>
        <div class="stand-stage" id="stage" tabindex="-1"><div class="stand-inner" id="inner"></div></div>
        <div class="ink-bar hidden" id="inkbar"></div>
        <footer class="stand-foot">
          <button class="btn icon ghost" id="prev" aria-label="Página anterior">${ic('chevron-left', 22)}</button>
          <input type="range" id="slider" min="1" max="${this.pages.length}" value="${this.index + 1}" aria-label="Página">
          <span class="num" id="pnum"></span>
          <button class="btn icon ghost" id="next" aria-label="Página siguiente">${ic('chevron-right', 22)}</button>
        </footer>
      </div>`
    );
    this.el = $('.stand', this.root);
    this.stage = $('#stage', this.root);
    this.inner = $('#inner', this.root);
  }

  bind() {
    const on = (t, ev, fn, opts) => {
      t.addEventListener(ev, fn, opts);
      this.cleanup.push(() => t.removeEventListener(ev, fn, opts));
    };
    $('#prev', this.root).onclick = () => this.step(-1);
    $('#next', this.root).onclick = () => this.step(1);
    $('#slider', this.root).oninput = (e) => this.goTo(Number(e.target.value) - 1);
    $('#annotate', this.root).onclick = () => this.setAnnotate(!this.annotate);
    $('#layout', this.root).onclick = (e) => this.menu(e.currentTarget, this.layoutMenu());
    $('#color', this.root).onclick = (e) => this.menu(e.currentTarget, this.colorMenu());
    $('#zin', this.root).onclick = () => this.setZoom(this.zoom * 1.25);
    $('#zout', this.root).onclick = () => this.setZoom(this.zoom / 1.25);
    $('#more', this.root).onclick = (e) => this.menu(e.currentTarget, this.moreMenu());
    $('#docs-btn', this.root).onclick = (e) => this.menu(e.currentTarget, this.docsMenu());
    const fsb = $('#fs', this.root);
    if (fsb) fsb.onclick = () => this.toggleFullscreen();

    on(document, 'keydown', (e) => this.onKey(e));
    let rt;
    on(window, 'resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => this.layout(), 120);
    });
    on(document, 'fullscreenchange', () => this.layout());
    on(document, 'visibilitychange', () => document.hidden && this.flushSaves());
    on(window, 'pagehide', () => this.flushSaves());
    // Zoom con ctrl/⌘ + rueda o gesto de pellizco en trackpad.
    on(
      this.stage,
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.01), true);
      },
      { passive: false }
    );
    this.bindGestures(on);
    if (this.channel) {
      this.channel.onmessage = (m) => this.onChannel(m.data);
    }
  }

  // ---------- Disposición de páginas ----------

  get mode() {
    if (this.layoutPref !== 'auto') return this.layoutPref;
    const r = this.stage.getBoundingClientRect();
    return r.width > r.height * 1.15 && r.width >= 900 ? 'double' : 'single';
  }

  get stepSize() {
    return this.mode === 'double' ? 2 : 1;
  }

  async layout() {
    if (!this.stage) return;
    this.el.dataset.mode = this.mode;
    this.observer?.disconnect();
    this.inner.innerHTML = '';
    this.sheets = [];
    if (this.mode === 'scroll') return this.layoutScroll();
    if (this.mode === 'double' && this.index % 2 === 1) this.index -= 1;
    const r = this.stage.getBoundingClientRect();
    const W = r.width - 16;
    const H = r.height - 16;
    const idxs = [this.index, this.index + 1].slice(0, this.stepSize).filter((i) => i < this.pages.length);
    const sizes = idxs.map((i) => this.renderer.sizes.get(this.pages[i].id) || { w: 612, h: 792 });
    const gap = idxs.length > 1 ? 8 : 0;
    const ratioSum = sizes.reduce((n, s) => n + s.w / s.h, 0);
    const pageH = Math.min(H, (W - gap) / ratioSum) * this.zoom;
    this.inner.classList.toggle('zoomed', this.zoom > 1.001);
    for (const [k, i] of idxs.entries()) {
      const s = sizes[k];
      const cssW = (pageH * s.w) / s.h;
      const sheet = this.makeSheet(i, cssW, pageH);
      this.inner.append(sheet.el);
      this.sheets.push(sheet);
    }
    await Promise.all(this.sheets.map((sh) => this.paintSheet(sh)));
    this.updateIndicator();
    this.persistPos();
    // Prepara las siguientes y la anterior para pasar sin espera.
    const pre = [];
    for (let k = 1; k <= 2; k++) {
      const n = this.index + this.stepSize * k - (k === 1 ? 0 : 0);
      for (let j = 0; j < this.stepSize; j++) if (this.pages[n + j]) pre.push(this.pages[n + j]);
    }
    if (this.pages[this.index - 1]) pre.push(this.pages[this.index - 1]);
    const w = this.sheets[0]?.cssW || 600;
    this.renderer.prefetch(pre, w);
  }

  layoutScroll() {
    const r = this.stage.getBoundingClientRect();
    const baseW = Math.min(r.width - 24, 1100) * this.zoom;
    this.inner.classList.toggle('zoomed', this.zoom > 1.001);
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          const sh = this.sheets[Number(en.target.dataset.i)];
          if (en.isIntersecting && !sh.painted) this.paintSheet(sh);
        }
        this.updateScrollIndex();
      },
      { root: this.stage, rootMargin: '150% 0px', threshold: [0, 0.5, 1] }
    );
    this.pages.forEach((p, i) => {
      const s = this.renderer.sizes.get(p.id) || { w: 612, h: 792 };
      const sheet = this.makeSheet(i, baseW, (baseW * s.h) / s.w);
      this.inner.append(sheet.el);
      this.sheets.push(sheet);
      this.observer.observe(sheet.el);
    });
    const onScroll = () => this.updateScrollIndex();
    this.stage.addEventListener('scroll', onScroll, { passive: true });
    this.cleanup.push(() => this.stage.removeEventListener('scroll', onScroll));
    requestAnimationFrame(() => this.sheets[this.index]?.el.scrollIntoView({ block: 'start' }));
    this.updateIndicator();
  }

  updateScrollIndex() {
    if (this.mode !== 'scroll') return;
    const top = this.stage.getBoundingClientRect().top;
    let best = 0;
    for (const sh of this.sheets) {
      const r = sh.el.getBoundingClientRect();
      if (r.top - top <= this.stage.clientHeight * 0.4) best = sh.i;
    }
    if (best !== this.index) {
      this.index = best;
      this.updateIndicator();
      this.persistPos();
      this.broadcast();
    }
  }

  makeSheet(i, cssW, cssH) {
    const page = this.pages[i];
    const el = document.createElement('div');
    el.className = 'sheet';
    el.dataset.i = i;
    el.style.width = `${cssW}px`;
    el.style.height = `${cssH}px`;
    el.innerHTML = '<canvas class="pg"></canvas><canvas class="ink"></canvas>';
    const sheet = { i, page, el, cssW, cssH, pg: el.firstChild, ink: el.lastChild, painted: false };
    this.bindInk(sheet);
    return sheet;
  }

  async paintSheet(sh) {
    sh.painted = true;
    try {
      await this.renderer.paint(sh.page, sh.pg, sh.cssW);
    } catch (e) {
      console.error(e);
      sh.el.classList.add('broken');
      sh.el.dataset.err = 'No se pudo mostrar esta página';
    }
    this.sizeInk(sh);
    this.drawInk(sh);
  }

  sizeInk(sh) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    sh.ink.width = Math.round(sh.cssW * dpr);
    sh.ink.height = Math.round(sh.cssH * dpr);
    sh.ink.style.width = `${sh.cssW}px`;
    sh.ink.style.height = `${sh.cssH}px`;
    sh.dpr = dpr;
  }

  // ---------- Navegación ----------

  updateIndicator() {
    const n = this.pages.length;
    const last = Math.min(n, this.index + (this.mode === 'double' ? 2 : 1));
    const label = this.mode === 'double' && last > this.index + 1 ? `${this.index + 1}–${last} / ${n}` : `${this.index + 1} / ${n}`;
    $('#pnum', this.root).textContent = label;
    const sl = $('#slider', this.root);
    sl.value = this.index + 1;
  }

  persistPos() {
    if (!this.mirror) pref.set(`pos.${this.doc.id}`, this.index);
  }

  async goTo(i, { fromChannel = false } = {}) {
    i = Math.max(0, Math.min(this.pages.length - 1, i));
    if (this.mode === 'double') i -= i % 2;
    if (i === this.index && this.sheets.length) return;
    this.commitText();
    this.clearSelection();
    this.index = i;
    if (this.mode === 'scroll') {
      this.sheets[i]?.el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      this.updateIndicator();
    } else {
      this.zoom = 1;
      await this.layout();
      this.stage.scrollTo(0, 0);
    }
    if (!fromChannel) this.broadcast();
  }

  step(dir) {
    const target = this.index + dir * this.stepSize;
    if (target >= this.pages.length) return this.jumpDoc(1);
    if (target < 0) return this.jumpDoc(-1);
    this.goTo(target);
  }

  jumpDoc(dir) {
    if (this.mirror || !this.allDocs?.length) return;
    const k = this.allDocs.findIndex((d) => d.id === this.doc.id);
    const next = this.allDocs[k + dir];
    if (!next) {
      toast(dir > 0 ? 'Es la última página' : 'Es la primera página');
      return;
    }
    ss.set('ma.stand.start', dir > 0 ? '0' : '-1');
    toast(`${dir > 0 ? 'Siguiente' : 'Anterior'}: ${next.name}`);
    go(`/atril/${next.id}`);
  }

  onKey(e) {
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return e.shiftKey ? this.redo() : this.undo();
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      return this.redo();
    }
    if (this.annotate && (e.key === 'Delete' || e.key === 'Backspace') && this.selection.ids.length) {
      e.preventDefault();
      return this.deleteSelection();
    }
    if (NEXT_KEYS.has(e.key)) {
      e.preventDefault();
      this.step(1);
    } else if (PREV_KEYS.has(e.key)) {
      e.preventDefault();
      this.step(-1);
    } else if (e.key === 'Home') this.goTo(0);
    else if (e.key === 'End') this.goTo(this.pages.length - 1);
    else if (e.key === 'f' && !mod) this.toggleFullscreen();
    else if (e.key === 'Escape' && this.annotate) this.setAnnotate(false);
    else if ((e.key === '+' || e.key === '=') && !mod) this.setZoom(this.zoom * 1.25);
    else if (e.key === '-' && !mod) this.setZoom(this.zoom / 1.25);
  }

  /** Toques: tercio izquierdo/derecho cambia de página, centro muestra/oculta controles. Deslizar también cambia. */
  bindGestures(on) {
    const pts = new Map();
    let start = null;
    let pinch = null;
    on(this.stage, 'pointerdown', (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && !this.drawing) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.zoom };
        start = null;
      } else if (pts.size === 1) {
        start = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType };
      }
    });
    on(this.stage, 'pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const k = Math.hypot(a.x - b.x, a.y - b.y) / pinch.d;
        this.inner.style.transform = `scale(${Math.max(0.5, Math.min(4, k))})`;
        pinch.k = k;
      }
    });
    const end = (e) => {
      pts.delete(e.pointerId);
      if (pinch && pts.size < 2) {
        this.inner.style.transform = '';
        if (pinch.k) this.setZoom(pinch.zoom * pinch.k);
        pinch = null;
        return;
      }
      if (!start || e.type === 'pointercancel') return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const dt = performance.now() - start.t;
      start = null;
      if (this.drawing || this.suppressTap) {
        this.suppressTap = false;
        return;
      }
      if (e.target.closest('button, a, input, textarea')) return;
      const inkActive = this.annotate && (e.pointerType !== 'touch' || !this.penSeen);
      if (inkActive && e.target.classList.contains('ink')) return;
      const zoomed = this.zoom > 1.001 || this.mode === 'scroll';
      if (!zoomed && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 600) {
        this.step(dx < 0 ? 1 : -1);
        return;
      }
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && dt < 400) {
        const r = this.stage.getBoundingClientRect();
        const fx = (e.clientX - r.left) / r.width;
        if (fx < 0.28) this.step(-1);
        else if (fx > 0.72) this.step(1);
        else if (!this.mirror) this.el.classList.toggle('chrome-off');
      }
    };
    on(this.stage, 'pointerup', end);
    on(this.stage, 'pointercancel', end);
  }

  setZoom(z, keepFocus = false) {
    z = Math.max(1, Math.min(4, z));
    if (Math.abs(z - this.zoom) < 0.01) return;
    const st = this.stage;
    const fx = (st.scrollLeft + st.clientWidth / 2) / Math.max(1, st.scrollWidth);
    const fy = (st.scrollTop + st.clientHeight / 2) / Math.max(1, st.scrollHeight);
    this.zoom = z;
    this.layout().then(() => {
      st.scrollLeft = fx * st.scrollWidth - st.clientWidth / 2;
      st.scrollTop = fy * st.scrollHeight - st.clientHeight / 2;
    });
  }

  toggleFullscreen() {
    const doc = document;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
    else {
      const el = this.el;
      (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
    }
  }

  // ---------- Pantalla externa / espejo ----------

  broadcast() {
    if (this.mirror || !this.channel) return;
    this.channel.postMessage({ type: 'page', docId: this.doc.id, index: this.index });
  }

  onChannel(m) {
    if (!m || m.docId !== this.doc.id) {
      if (this.mirror && m?.type === 'page' && m.docId) {
        ss.set('ma.stand.start', String(m.index));
        go(`/atril/${m.docId}?espejo`);
      }
      return;
    }
    if (m.type === 'page' && this.mirror) this.goTo(m.index, { fromChannel: true });
    if (m.type === 'ink') {
      annotations.loadForDoc(this.ctx, this.doc.id).then((a) => {
        this.anns = a;
        this.sheets.forEach((sh) => this.drawInk(sh));
      });
    }
  }

  openMirror() {
    const url = `${location.href.split('#')[0]}#/atril/${encodeURIComponent(this.doc.id)}?espejo`;
    const w = window.open(url, 'ma-espejo', 'popup,width=1024,height=768');
    if (!w) return toast('El navegador bloqueó la ventana. Permite ventanas emergentes para este sitio.', 'error');
    setTimeout(() => this.broadcast(), 1200);
    toast('Arrastra la ventana nueva a la otra pantalla y ponla en pantalla completa.');
  }

  // ---------- Menús ----------

  menu(anchor, content) {
    $$('.popover').forEach((p) => p.remove());
    const p = document.createElement('div');
    p.className = 'popover stand-pop';
    p.innerHTML = content.__raw;
    document.body.append(p);
    const r = anchor.getBoundingClientRect();
    const w = p.offsetWidth;
    p.style.top = `${r.bottom + 6}px`;
    p.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    p.style.position = 'fixed';
    const close = (e) => {
      if (!p.contains(e.target) || e.target.closest('[data-close], a')) {
        setTimeout(() => p.remove());
        document.removeEventListener('pointerdown', close, true);
      }
    };
    setTimeout(() => document.addEventListener('pointerdown', close, true));
    $$('[data-act]', p).forEach(
      (b) =>
        (b.onclick = () => {
          p.remove();
          document.removeEventListener('pointerdown', close, true);
          this.action(b.dataset.act, b.dataset.val);
        })
    );
  }

  layoutMenu() {
    const opt = (v, label, icon) => html`<button data-act="layout" data-val="${v}">${ic(this.layoutPref === v ? 'check' : icon, 16)}${label}</button>`;
    return html`${opt('auto', 'Automática (2 páginas en horizontal)', 'layout-grid')}${opt('single', 'Una página', 'file')}${opt('double', 'Dos páginas', 'columns-2')}${opt('scroll', 'Desplazamiento continuo', 'rows-3')}`;
  }

  colorMenu() {
    const opt = (v, label) => html`<button data-act="color" data-val="${v}">${ic(this.colorMode === v ? 'check' : 'contrast', 16)}${label}</button>`;
    return html`${opt('normal', 'Normal')}${opt('dark', 'Modo oscuro')}${opt('invert', 'Invertir colores')}${opt('sepia', 'Sepia (descanso visual)')}`;
  }

  moreMenu() {
    return html`
      ${this.canOrganize ? html`<button data-act="organize">${ic('layout-grid', 16)}Organizar páginas</button>` : ''}
      ${this.canOrganize ? html`<button data-act="duplicate">${ic('copy', 16)}Duplicar documento</button>` : ''}
      <button data-act="mirror">${ic('monitor', 16)}Mostrar en otra pantalla</button>
      <button data-act="zoomin">${ic('zoom-in', 16)}Acercar</button>
      <button data-act="zoomout">${ic('zoom-out', 16)}Alejar</button>
      ${this.doc.songId ? html`<a href="#/cancion/${this.doc.songId}">${ic('music', 16)}Ver canción en la biblioteca</a>` : ''}
      <div class="faint small" style="padding:8px 10px;max-width:260px">Pedales Bluetooth y teclado: flechas, Av Pág/Re Pág o espacio cambian de página.</div>`;
  }

  docsMenu() {
    const k = this.allDocs.findIndex((d) => d.id === this.doc.id);
    return html`<div style="max-height:60vh;overflow:auto;min-width:280px">${this.allDocs.map(
      (d, i) => html`<a href="#/atril/${d.id}" class="${i === k ? 'on' : ''}">${ic(i === k ? 'check' : 'book-open', 16)}<span class="grow"><div class="ellipsis">${d.name}</div><div class="faint small ellipsis">${d.songTitle}</div></span></a>`
    )}</div>`;
  }

  async action(act, val) {
    if (act === 'layout') {
      this.layoutPref = val;
      pref.set('layout', val);
      this.zoom = 1;
      this.layout();
    } else if (act === 'color') {
      this.colorMode = val;
      pref.set('color', val);
      this.el.dataset.color = val;
      this.sheets.forEach((sh) => this.drawInk(sh));
    } else if (act === 'zoomin') this.setZoom(this.zoom * 1.25);
    else if (act === 'zoomout') this.setZoom(this.zoom / 1.25);
    else if (act === 'mirror') this.openMirror();
    else if (act === 'organize') this.organize();
    else if (act === 'duplicate') this.duplicate();
    else if (act === 'vis') {
      this.show[val] = !this.show[val];
      this.sheets.forEach((sh) => this.drawInk(sh));
    }
  }

  async duplicate() {
    const copy = await modal({
      title: 'Duplicar documento',
      submit: 'Duplicar',
      body: html`<label class="field"><span>Nombre de la copia</span><input class="input" name="name" value="${this.doc.name} (copia)"></label>
        <p class="faint small">La copia usa el mismo archivo (no ocupa más espacio). Se copian tus anotaciones y las compartidas.</p>`,
      onSubmit: (f) => docs.duplicateDoc(this.ctx, this.doc, f.elements.name.value),
    });
    if (copy) {
      toast('Documento duplicado');
      go(`/atril/${copy.id}`);
    }
  }

  async organize() {
    this.flushSaves();
    let pages = this.pages.slice();
    let name = this.doc.name;
    const thumbs = new Map();
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = html`<div class="modal organize">
      <div class="modal-head"><h2>Organizar páginas</h2><button class="btn icon ghost" data-x aria-label="Cerrar">${ic('x')}</button></div>
      <div class="modal-body">
        <label class="field" style="margin-bottom:14px"><span>Nombre del documento</span><input class="input" id="org-name" value="${name}"></label>
        <div class="org-grid" id="org-grid"></div>
        <p class="faint small" style="margin:14px 0 0">Arrastra o usa las flechas para reordenar. Quitar una página del documento no borra el archivo.</p>
      </div>
      <div class="err" style="padding:0 20px"></div>
      <div class="modal-foot">
        ${this.doc.stored && docs.isDefaultDoc(this.doc.id) ? html`<button class="btn ghost" data-reset style="margin-right:auto">Restablecer original</button>` : ''}
        <button class="btn ghost" data-x>Cancelar</button><button class="btn primary" data-save>Guardar</button>
      </div></div>`.__raw;
    document.body.append(scrim);
    const grid = $('#org-grid', scrim);
    const close = () => scrim.remove();
    $$('[data-x]', scrim).forEach((b) => (b.onclick = close));

    const thumb = async (p, canvas) => {
      try {
        if (!this.renderer.sizes.has(p.id)) await this.renderer.size(p);
        await this.renderer.paint(p, canvas, 110, Math.min(2, window.devicePixelRatio || 1));
      } catch {}
    };
    const paint = () => {
      grid.innerHTML = '';
      pages.forEach((p, i) => {
        const cell = document.createElement('div');
        cell.className = 'org-cell';
        cell.draggable = true;
        cell.dataset.i = i;
        cell.innerHTML = html`<div class="org-thumb"><canvas></canvas></div>
          <div class="org-row"><span class="num">${i + 1}</span><span class="faint small">${p.src === 'staff' ? 'pautada' : p.src === 'blank' ? 'en blanco' : p.src === 'image' ? 'imagen' : `pág. ${p.page}`}</span></div>
          <div class="org-row">
            <button class="btn icon ghost sm" data-mv="-1" aria-label="Mover antes" ${i === 0 ? 'disabled' : ''}>${ic('arrow-left', 15)}</button>
            <button class="btn icon ghost sm" data-mv="1" aria-label="Mover después" ${i === pages.length - 1 ? 'disabled' : ''}>${ic('arrow-right', 15)}</button>
            <button class="btn icon ghost sm" data-add aria-label="Insertar página después">${ic('file-plus', 15)}</button>
            <button class="btn icon ghost sm danger" data-rm aria-label="Quitar" ${pages.length < 2 ? 'disabled' : ''}>${ic('trash-2', 15)}</button>
          </div>`.__raw;
        grid.append(cell);
        const cv = $('canvas', cell);
        if (thumbs.has(p.id)) {
          const src = thumbs.get(p.id);
          cv.width = src.width;
          cv.height = src.height;
          cv.style.width = src.style.width;
          cv.style.height = src.style.height;
          cv.getContext('2d').drawImage(src, 0, 0);
        } else
          thumb(p, cv).then(() => {
            const keep = document.createElement('canvas');
            keep.width = cv.width;
            keep.height = cv.height;
            keep.style.width = cv.style.width;
            keep.style.height = cv.style.height;
            keep.getContext('2d').drawImage(cv, 0, 0);
            thumbs.set(p.id, keep);
          });
        $$('[data-mv]', cell).forEach((b) => (b.onclick = () => ((pages = docs.movePage(pages, i, i + Number(b.dataset.mv))), paint())));
        $('[data-rm]', cell).onclick = () => ((pages = docs.removePage(pages, i)), paint());
        $('[data-add]', cell).onclick = (e) => {
          const pop = html`<button data-k="blank">${ic('file', 16)}Página en blanco</button><button data-k="staff">${ic('music-4', 16)}Página pautada (pentagramas)</button>`;
          $$('.popover').forEach((x) => x.remove());
          const m = document.createElement('div');
          m.className = 'popover';
          m.style.position = 'fixed';
          m.style.zIndex = 70;
          m.innerHTML = pop.__raw;
          document.body.append(m);
          const r = e.currentTarget.getBoundingClientRect();
          m.style.top = `${r.bottom + 4}px`;
          m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
          const sz = this.renderer.sizes.get(p.id) || docs.BLANK_SIZE;
          $$('[data-k]', m).forEach(
            (b) =>
              (b.onclick = () => {
                m.remove();
                pages = docs.insertBlank(pages, i + 1, b.dataset.k, { w: sz.w, h: sz.h });
                paint();
              })
          );
          setTimeout(() => document.addEventListener('pointerdown', (ev) => !m.contains(ev.target) && m.remove(), { once: true, capture: true }));
        };
        cell.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', String(i));
          cell.classList.add('dragging');
        });
        cell.addEventListener('dragend', () => cell.classList.remove('dragging'));
        cell.addEventListener('dragover', (e) => e.preventDefault());
        cell.addEventListener('drop', (e) => {
          e.preventDefault();
          const from = Number(e.dataTransfer.getData('text/plain'));
          pages = docs.movePage(pages, from, i);
          paint();
        });
      });
    };
    paint();
    $('[data-save]', scrim).onclick = async () => {
      try {
        name = $('#org-name', scrim).value;
        const saved = await docs.saveDoc(this.ctx, this.doc, { pages, name });
        close();
        toast('Documento guardado');
        ss.set('ma.stand.start', String(Math.min(this.index, saved.pages.length - 1)));
        this.reopen();
      } catch (e) {
        $('.err', scrim).textContent = e.message;
      }
    };
    const reset = $('[data-reset]', scrim);
    if (reset)
      reset.onclick = async () => {
        await docs.deleteDoc(this.ctx, this.doc.id);
        close();
        toast('Documento restablecido');
        this.reopen();
      };
  }

  reopen() {
    const ctx = this.ctx;
    const id = this.doc.id;
    this.destroy();
    standView(this.root, [id, ''], { ctx });
  }

  // =====================================================================
  // Anotaciones
  // =====================================================================

  setAnnotate(on) {
    if (this.mirror) return;
    this.commitText();
    this.clearSelection();
    this.annotate = on;
    this.el.classList.toggle('annotating', on);
    $('#annotate', this.root).classList.toggle('on', on);
    $('#inkbar', this.root).classList.toggle('hidden', !on);
    if (on) {
      this.el.classList.remove('chrome-off');
      this.renderInkBar();
    }
  }

  renderInkBar() {
    const bar = $('#inkbar', this.root);
    const tools = [
      ['pen', 'pen-line', 'Lápiz'],
      ['highlighter', 'highlighter', 'Resaltador'],
      ['text', 'type', 'Texto'],
      ['eraser', 'eraser', 'Borrador'],
      ['select', 'square-dashed-mouse-pointer', 'Selección'],
    ];
    const palette = this.tool === 'highlighter' ? ink.HIGHLIGHT_COLORS : ink.COLORS;
    const cur = this.tool === 'highlighter' ? this.hlColor : this.color;
    const h = this.historyFor(this.activePageId, this.layer);
    const hasSel = this.selection.ids.length > 0;
    mount(
      bar,
      html`<div class="ink-group">${tools.map(
        ([t, icon, label]) => html`<button class="btn icon ghost tool ${this.tool === t ? 'on' : ''}" data-tool="${t}" title="${label}" aria-label="${label}">${ic(icon)}</button>`
      )}</div>
      <div class="ink-group">${palette.map(
        (c) => html`<button class="swatch ${c === cur ? 'on' : ''}" data-colorv="${c}" style="--c:${c}" aria-label="Color ${c}"></button>`
      )}</div>
      ${this.tool === 'pen' ? html`<div class="ink-group">${Object.keys(ink.WIDTHS).map(
        (w, k) => html`<button class="btn icon ghost tool ${this.width === w ? 'on' : ''}" data-width="${w}" aria-label="Grosor ${w}"><span class="dot-w" style="width:${4 + k * 4}px;height:${4 + k * 4}px"></span></button>`
      )}</div>` : ''}
      ${this.tool === 'text' ? html`<div class="ink-group">${Object.keys(ink.TEXT_SIZES).map(
        (s, k) => html`<button class="btn icon ghost tool ${this.textSize === s ? 'on' : ''}" data-tsize="${s}" aria-label="Tamaño ${s}" style="font-size:${12 + k * 4}px;font-weight:600">A</button>`
      )}</div>` : ''}
      ${hasSel ? html`<div class="ink-group"><button class="btn sm danger" data-delsel>${ic('trash-2', 15)}Borrar selección</button></div>` : ''}
      <div class="ink-group">
        <button class="btn icon ghost" data-undo ${h?.canUndo ? '' : 'disabled'} aria-label="Deshacer" title="Deshacer">${ic('undo-2')}</button>
        <button class="btn icon ghost" data-redo ${h?.canRedo ? '' : 'disabled'} aria-label="Rehacer" title="Rehacer">${ic('redo-2')}</button>
      </div>
      <div class="ink-group layer">
        <button class="btn sm ${this.layer === 'personal' ? 'primary' : ''}" data-layer="personal">Mías</button>
        ${this.canShared ? html`<button class="btn sm ${this.layer === 'shared' ? 'primary' : ''}" data-layer="shared">Compartidas</button>` : ''}
        <button class="btn icon ghost sm" data-vis title="Mostrar u ocultar capas" aria-label="Capas visibles">${ic('layers', 16)}</button>
      </div>
      <button class="btn sm" data-done>${ic('check', 15)}Listo</button>`
    );
    $$('[data-tool]', bar).forEach((b) => (b.onclick = () => ((this.commitText(), this.clearSelection(), (this.tool = b.dataset.tool)), this.renderInkBar())));
    $$('[data-colorv]', bar).forEach(
      (b) =>
        (b.onclick = () => {
          if (this.tool === 'highlighter') this.hlColor = b.dataset.colorv;
          else this.color = b.dataset.colorv;
          if (this.selection.ids.length) this.recolorSelection(b.dataset.colorv);
          this.renderInkBar();
        })
    );
    $$('[data-width]', bar).forEach((b) => (b.onclick = () => ((this.width = b.dataset.width), this.renderInkBar())));
    $$('[data-tsize]', bar).forEach((b) => (b.onclick = () => ((this.textSize = b.dataset.tsize), this.renderInkBar())));
    $$('[data-layer]', bar).forEach(
      (b) =>
        (b.onclick = () => {
          this.commitText();
          this.clearSelection();
          this.layer = b.dataset.layer;
          this.show[this.layer] = true;
          this.renderInkBar();
          this.sheets.forEach((sh) => this.drawInk(sh));
        })
    );
    $('[data-vis]', bar).onclick = (e) =>
      this.menu(
        e.currentTarget,
        html`<button data-act="vis" data-val="personal">${ic(this.show.personal ? 'eye' : 'eye-off', 16)}Mis anotaciones</button>
        <button data-act="vis" data-val="shared">${ic(this.show.shared ? 'eye' : 'eye-off', 16)}Anotaciones compartidas</button>`
      );
    $('[data-undo]', bar).onclick = () => this.undo();
    $('[data-redo]', bar).onclick = () => this.redo();
    $('[data-done]', bar).onclick = () => this.setAnnotate(false);
    const ds = $('[data-delsel]', bar);
    if (ds) ds.onclick = () => this.deleteSelection();
  }

  itemsFor(pageId, scope) {
    return this.anns[scope][pageId] || [];
  }

  historyFor(pageId, scope) {
    if (!pageId) return null;
    const key = `${scope}|${pageId}`;
    if (!this.histories.has(key)) this.histories.set(key, new ink.History(this.itemsFor(pageId, scope)));
    return this.histories.get(key);
  }

  commit(pageId, scope, next) {
    this.historyFor(pageId, scope).apply(next);
    this.setItems(pageId, scope, next);
  }

  setItems(pageId, scope, items) {
    this.anns[scope][pageId] = items;
    this.activePageId = pageId;
    const sh = this.sheets.find((s) => s.page.id === pageId);
    if (sh) this.drawInk(sh);
    this.scheduleSave(pageId, scope);
    if (this.annotate) this.renderInkBar();
  }

  scheduleSave(pageId, scope) {
    const key = `${scope}|${pageId}`;
    clearTimeout(this.saveTimers.get(key)?.t);
    const run = () => {
      this.saveTimers.delete(key);
      annotations
        .savePage(this.ctx, this.doc.id, pageId, scope, this.itemsFor(pageId, scope))
        .then(() => this.channel?.postMessage({ type: 'ink', docId: this.doc.id }))
        .catch(showError);
    };
    this.saveTimers.set(key, { t: setTimeout(run, 350), run });
  }

  flushSaves() {
    for (const { t, run } of this.saveTimers.values()) {
      clearTimeout(t);
      run();
    }
    this.saveTimers.clear();
  }

  undo() {
    const pid = this.activePageId;
    const items = this.historyFor(pid, this.layer)?.undo();
    if (items) {
      this.clearSelection();
      this.setItems(pid, this.layer, items);
    }
  }

  redo() {
    const pid = this.activePageId;
    const items = this.historyFor(pid, this.layer)?.redo();
    if (items) {
      this.clearSelection();
      this.setItems(pid, this.layer, items);
    }
  }

  clearSelection() {
    const had = this.selection.ids.length || this.selection.rect;
    const pid = this.selection.pageId;
    this.selection = { pageId: null, ids: [] };
    if (had) {
      const sh = this.sheets.find((s) => s.page.id === pid);
      if (sh) this.drawInk(sh);
      if (this.annotate) this.renderInkBar();
    }
  }

  deleteSelection() {
    const { pageId, ids } = this.selection;
    if (!ids.length) return;
    const next = this.itemsFor(pageId, this.layer).filter((it) => !ids.includes(it.id));
    this.selection = { pageId: null, ids: [] };
    this.commit(pageId, this.layer, next);
  }

  recolorSelection(color) {
    const { pageId, ids } = this.selection;
    this.commit(pageId, this.layer, ink.recolor(this.itemsFor(pageId, this.layer), ids, color));
  }

  drawInk(sh, live = null) {
    if (!sh.dpr) return;
    const g = sh.ink.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, sh.ink.width, sh.ink.height);
    g.setTransform(sh.dpr, 0, 0, sh.dpr, 0, 0);
    const s = sh.cssW;
    const pid = sh.page.id;
    const editing = this.editingText?.pageId === pid ? this.editingText.id : null;
    const dark = this.colorMode === 'dark' || this.colorMode === 'invert';
    for (const scope of ['shared', 'personal']) {
      if (!this.show[scope]) continue;
      let items = live && live.scope === scope ? live.items : this.itemsFor(pid, scope);
      if (editing && scope === this.layer) items = items.filter((it) => it.id !== editing);
      g.globalAlpha = this.annotate && scope !== this.layer ? 0.45 : 1;
      ink.drawItems(g, items, s, dark);
    }
    g.globalAlpha = 1;
    if (live?.stroke) ink.drawItem(g, dark ? ink.forDarkPage(live.stroke) : live.stroke, s);
    const sel = this.selection;
    if (sel.pageId === pid) {
      const box = sel.rect || ink.selectionBox(this.itemsFor(pid, this.layer), sel.ids);
      if (box) {
        const x0 = Math.min(box.x0, box.x1 ?? box.x0), y0 = Math.min(box.y0, box.y1);
        g.save();
        g.setLineDash([6, 4]);
        g.strokeStyle = '#c9a961';
        g.lineWidth = 1.5;
        g.strokeRect(x0 * s - 4, y0 * s - 4, Math.abs(box.x1 - box.x0) * s + 8, Math.abs(box.y1 - box.y0) * s + 8);
        g.restore();
      }
    }
  }

  /** Eventos de lápiz/dedo/ratón sobre la capa de tinta de una hoja. */
  bindInk(sh) {
    const c = sh.ink;
    let cur = null;
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      const s = r.width;
      return [(e.clientX - r.left) / s, (e.clientY - r.top) / s, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
    };
    c.addEventListener('pointerdown', (e) => {
      if (!this.annotate || this.mirror) return;
      if (e.pointerType === 'pen' && !this.penSeen) {
        this.penSeen = true;
        pref.set('pen', '1');
        toast('Lápiz detectado: el dedo ahora desplaza y el lápiz escribe.');
      }
      if (e.pointerType === 'touch' && this.penSeen) return; // rechazo de palma
      if (e.button > 0) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      this.drawing = true;
      this.activePageId = sh.page.id;
      const p = pos(e);
      const pid = sh.page.id;
      if (this.tool === 'text') {
        cur = { tool: 'text', start: p };
        return;
      }
      this.commitText();
      if (this.tool === 'select') {
        const sel = this.selection;
        const box = sel.pageId === pid && ink.selectionBox(this.itemsFor(pid, this.layer), sel.ids);
        if (box && p[0] >= box.x0 - 0.01 && p[0] <= box.x1 + 0.01 && p[1] >= box.y0 - 0.01 && p[1] <= box.y1 + 0.01) {
          cur = { tool: 'move', start: p, base: this.itemsFor(pid, this.layer) };
        } else {
          this.selection = { pageId: pid, ids: [], rect: { x0: p[0], y0: p[1], x1: p[0], y1: p[1] } };
          cur = { tool: 'select' };
        }
        return;
      }
      if (this.tool === 'eraser') {
        cur = { tool: 'eraser', path: [p], base: this.itemsFor(pid, this.layer) };
        cur.items = ink.erase(cur.base, [p], 0.012);
        this.drawInk(sh, { scope: this.layer, items: cur.items });
        return;
      }
      cur = { tool: this.tool, points: [p] };
    });
    c.addEventListener('pointermove', (e) => {
      if (!cur || !this.drawing) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const pts = (evs.length ? evs : [e]).map(pos);
      const pid = sh.page.id;
      if (cur.tool === 'pen' || cur.tool === 'highlighter') {
        cur.points.push(...pts);
        const stroke = {
          type: cur.tool,
          color: cur.tool === 'highlighter' ? this.hlColor : this.color,
          width: cur.tool === 'highlighter' ? ink.HIGHLIGHT_WIDTH : ink.WIDTHS[this.width],
          points: cur.points,
        };
        this.drawInk(sh, { stroke });
      } else if (cur.tool === 'eraser') {
        cur.path.push(...pts);
        cur.items = ink.erase(cur.items, pts, 0.012);
        this.drawInk(sh, { scope: this.layer, items: cur.items });
      } else if (cur.tool === 'select') {
        const p = pts[pts.length - 1];
        this.selection.rect.x1 = p[0];
        this.selection.rect.y1 = p[1];
        this.drawInk(sh);
      } else if (cur.tool === 'move') {
        const p = pts[pts.length - 1];
        cur.dx = p[0] - cur.start[0];
        cur.dy = p[1] - cur.start[1];
        const moved = ink.moveItems(cur.base, this.selection.ids, cur.dx, cur.dy);
        this.anns[this.layer][pid] = moved;
        this.drawInk(sh);
      }
    });
    const up = (e) => {
      if (!cur) return;
      const pid = sh.page.id;
      const done = cur;
      cur = null;
      this.drawing = false;
      this.suppressTap = true;
      if (done.tool === 'pen' || done.tool === 'highlighter') {
        if (e.type === 'pointercancel' && done.points.length < 3) return this.drawInk(sh);
        const stroke = ink.makeStroke(done.tool, done.points, {
          color: done.tool === 'highlighter' ? this.hlColor : this.color,
          width: ink.WIDTHS[this.width],
        });
        this.commit(pid, this.layer, [...this.itemsFor(pid, this.layer), stroke]);
      } else if (done.tool === 'eraser') {
        if (done.items.length !== done.base.length) this.commit(pid, this.layer, done.items);
        else this.drawInk(sh);
      } else if (done.tool === 'select') {
        const ids = ink.selectInRect(this.itemsFor(pid, this.layer), this.selection.rect);
        this.selection = { pageId: pid, ids };
        this.drawInk(sh);
        this.renderInkBar();
      } else if (done.tool === 'move') {
        this.anns[this.layer][pid] = done.base;
        if (done.dx || done.dy) this.commit(pid, this.layer, ink.moveItems(done.base, this.selection.ids, done.dx, done.dy));
        else this.drawInk(sh);
      } else if (done.tool === 'text') {
        const p = pos(e);
        const hit = [...this.itemsFor(pid, this.layer)].reverse().find((it) => it.type === 'text' && ink.hits(it, p[0], p[1], 0.004));
        this.editText(sh, hit || null, done.start);
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
  }

  editText(sh, item, at) {
    this.commitText();
    const s = sh.cssW;
    const size = item?.size ?? ink.TEXT_SIZES[this.textSize];
    const color = item?.color ?? this.color;
    const ta = document.createElement('textarea');
    ta.className = 'ink-text';
    ta.value = item?.text || '';
    ta.rows = Math.max(1, ta.value.split('\n').length);
    ta.style.left = `${(item?.x ?? at[0]) * s}px`;
    ta.style.top = `${(item?.y ?? at[1]) * s}px`;
    ta.style.fontSize = `${size * s}px`;
    ta.style.color = color;
    ta.placeholder = 'Escribe…';
    sh.el.append(ta);
    this.editingText = { sh, ta, item, at, size, color, pageId: sh.page.id, id: item?.id };
    this.drawInk(sh);
    const fit = () => {
      ta.style.height = 'auto';
      ta.style.height = `${ta.scrollHeight}px`;
      ta.style.width = 'auto';
      ta.style.width = `${Math.max(60, ta.scrollWidth + 6)}px`;
    };
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.commitText();
      } else if (e.key === 'Escape') {
        ta.value = item?.text || '';
        this.commitText();
      }
    });
    ta.addEventListener('blur', () => setTimeout(() => this.editingText?.ta === ta && this.commitText(), 0));
    // El foco debe darse dentro del mismo toque: iPad/iPhone solo abren el teclado así.
    ta.focus({ preventScroll: true });
    fit();
  }

  commitText() {
    const ed = this.editingText;
    if (!ed) return;
    this.editingText = null;
    const text = ed.ta.value.replace(/\s+$/, '');
    ed.ta.remove();
    const pid = ed.pageId;
    const items = this.itemsFor(pid, this.layer);
    let next;
    if (ed.item) {
      next = text ? items.map((it) => (it.id === ed.item.id ? { ...it, text } : it)) : items.filter((it) => it.id !== ed.item.id);
      if (text === ed.item.text) return this.drawInk(ed.sh);
    } else {
      if (!text) return this.drawInk(ed.sh);
      next = [...items, ink.makeText(ed.at[0], ed.at[1], text, { color: ed.color, size: ed.size })];
    }
    this.commit(pid, this.layer, next);
  }
}
