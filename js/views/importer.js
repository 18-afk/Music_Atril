// Importador inteligente de canciones: lee un PDF, Word, TXT o imagen, reconstruye
// la canción como cifrado editable y la guarda en la biblioteca después de revisarla.

import * as lib from '../library/songs.js';
import * as charts from '../chords/charts.js';
import * as cp from '../chords/chordpro.js';
import * as T from '../chords/theory.js';
import { chartHTML, styleVars, fitLines } from '../chords/render.js';
import { DEFAULT_STYLE } from '../chords/charts.js';
import { extract, IMPORT_ACCEPT, disposeOcr } from '../importer/extract.js';
import { analyze } from '../importer/analyze.js';
import { loadPdfJs, PDF_OPTS } from '../stand/render.js';
import { can, LEVEL } from '../core/permissions.js';
import { html, raw, ic, mount, $, $$, toast, showError, modal, confirmDialog } from '../ui/dom.js';
import { INSTRUMENT_SUGGESTIONS, askText, diatonic } from './chart.js';
import { go } from '../main.js';

const FORMAT_NAMES = { pdf: 'PDF', docx: 'Word (.docx)', doc: 'Word 97–2003 (.doc)', txt: 'Texto', image: 'Imagen' };
const METHOD_NAMES = { texto: 'texto del archivo', ocr: 'reconocimiento de texto (OCR)', mixto: 'texto del archivo y OCR' };
const KIND_LABEL = { title: 'Título', meta: 'Datos', chord: 'Acorde', ocr: 'OCR', position: 'Posición', section: 'Sección', info: 'Aviso' };

export async function importerView(el, [query = ''], { ctx }) {
  if (!can(ctx.membership, ctx.church, 'library', LEVEL.edit)) {
    mount(el, html`<div class="empty">No tienes permiso para agregar canciones.</div>`);
    return;
  }
  const params = new URLSearchParams(query);
  const fromFileId = params.get('file');

  const pick = () => {
    mount(
      el,
      html`
      <a class="small muted row" href="#/biblioteca" style="gap:4px;margin-bottom:12px">${ic('chevron-left', 16)}Biblioteca</a>
      <div class="page-head"><div><h1>Importar canción</h1>
        <p>Sube el cifrado o la letra en PDF, Word, TXT o una foto. Se reconstruye como cifrado editable para que lo revises antes de guardarlo.</p></div></div>
      <section class="card card-pad stack">
        <label class="drop imp-drop" id="drop">${ic('scan-text', 30)}
          <div style="margin-top:8px;font-weight:600">Arrastra el archivo o toca para elegir</div>
          <div class="faint small">PDF · Word (.docx, .doc) · TXT / ChordPro · PNG · JPG</div>
          <input type="file" id="file-in" accept="${IMPORT_ACCEPT}" hidden></label>
        <ul class="imp-how faint small">
          <li>Se detectan título, secciones (intro, verso, pre-coro, coro, puente, final), acordes y su posición sobre la letra.</li>
          <li>El tono, el BPM y el compás solo se llenan si el documento los dice. Nada se inventa.</li>
          <li>Lo dudoso queda marcado para que lo revises. El archivo original se guarda junto a la canción como referencia.</li>
          <li>Las fotos y los PDF escaneados se leen con OCR dentro del dispositivo; el archivo no se sube a ningún servidor.</li>
        </ul>
      </section>`
    );
    const input = $('#file-in', el);
    const drop = $('#drop', el);
    input.onchange = () => input.files[0] && choose(input.files[0]);
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = e.dataTransfer.files[0];
      if (f) choose(f);
    });
  };

  // PDF o imagen: verlo tal cual en el atril, o convertirlo en canción editable.
  const choose = (file) => {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(ext)) return run(file, null);
    const base = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
    mount(
      el,
      html`
      <div class="page-head"><div><h1>¿Qué hacemos con este archivo?</h1><p class="ellipsis">${file.name}</p></div></div>
      <div class="imp-choice">
        <button class="card card-pad imp-opt" id="opt-convert">
          ${ic('scan-text', 26)}<b>Convertir a canción editable</b>
          <span class="muted small">Se lee el texto y los acordes, lo revisas y queda un cifrado que se puede transponer, con capo, cifrado latino o numérico y tamaño de letra.</span>
          <span class="tag">Recomendado para cifrados y letras</span>
        </button>
        <form class="card card-pad imp-opt" id="opt-stand">
          ${ic('book-open', 26)}<b>Ver tal cual en el atril</b>
          <span class="muted small">Se guarda el ${ext === 'pdf' ? 'PDF' : 'archivo'} como está, para leerlo y anotarlo con el dedo o el Apple Pencil. No se puede transponer.</span>
          <span class="tag">Mejor para partituras, escaneos o PDF en columnas</span>
          <label class="field" style="width:100%;margin-top:6px"><span>Canción</span>
            <input class="input" name="title" value="${base}" placeholder="Nombre de la canción"></label>
          <button class="btn primary" style="width:100%">${ic('book-open', 16)}Guardar y abrir en el atril</button>
        </form>
      </div>
      <button class="btn ghost" id="back" style="margin-top:14px">Elegir otro archivo</button>`
    );
    $('#back', el).onclick = pick;
    $('#opt-convert', el).onclick = () => run(file, null);
    $('#opt-stand', el).onsubmit = async (e) => {
      e.preventDefault();
      const title = e.target.elements.title.value.trim();
      if (!title) return toast('Escribe el nombre de la canción.', 'error');
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      try {
        const norm = lib.normalizeText(title).trim();
        const same = (await lib.listSongs(ctx, {})).find((x) => lib.normalizeText(x.title).trim() === norm);
        const song = same || (await lib.createSong(ctx, { title, timeSig: '' }));
        const f = await lib.addFile(ctx, song.id, file);
        toast(same ? `Agregado a «${song.title}»` : 'Canción creada');
        go(`/atril/file:${f.id}`);
      } catch (err) {
        showError(err);
        btn.disabled = false;
      }
    };
  };

  let cancelled = false;
  const run = async (file, libFile) => {
    cancelled = false;
    mount(
      el,
      html`
      <div class="page-head"><div><h1>Importar canción</h1><p class="ellipsis">${file.name}</p></div></div>
      <section class="card card-pad stack imp-progress">
        <div class="row"><span class="spinner"></span><b id="step">Leyendo archivo…</b></div>
        <div class="bar-track"><div class="bar-fill" id="fill" style="width:2%"></div></div>
        <p class="faint small" id="hint" style="margin:0"></p>
        <div><button class="btn ghost sm" id="cancel">Cancelar</button></div>
      </section>`
    );
    $('#cancel', el).onclick = async () => {
      cancelled = true;
      await disposeOcr();
      libFile ? go(`/cancion/${libFile.songId}`) : pick();
    };
    try {
      const ex = await extract(file, {
        onProgress: ({ step, progress }) => {
          if (cancelled || !$('#step', el)) return;
          $('#step', el).textContent = step + '…';
          $('#fill', el).style.width = `${Math.max(2, Math.round((progress || 0) * 100))}%`;
          if (/OCR|idioma/.test(step)) $('#hint', el).textContent = 'La primera vez se cargan los datos del OCR (unos 10 MB); después queda guardado para usarse sin conexión.';
        },
      });
      if (cancelled) return;
      ex.origin = ex.warnings.includes('proportional') ? 'docx-proportional' : ex.method === 'ocr' ? 'ocr' : ex.format;
      const result = analyze(ex.lines, { origin: ex.origin });
      review(file, libFile, ex, result);
    } catch (e) {
      if (cancelled) return;
      mount(
        el,
        html`<div class="page-head"><div><h1>Importar canción</h1><p class="ellipsis">${file.name}</p></div></div>
        <section class="card card-pad stack"><div class="row" style="color:var(--danger)">${ic('circle-alert', 20)}<b>No se pudo leer el archivo</b></div>
          <p class="muted" style="margin:0">${e.message || String(e)}</p>
          <div><button class="btn" id="again">Elegir otro archivo</button></div></section>`
      );
      $('#again', el).onclick = pick;
      if (!(e && e.name === 'ImportError')) console.error(e);
    }
  };

  // ------------------------------------------------------------------
  // Revisión

  const review = async (file, libFile, ex, r, keep = null) => {
    const types = keep?.types || {};
    const allSongs = await lib.listSongs(ctx, { sort: 'title' });
    const categories = ctx.church.categories || [];
    let source = r.source;
    const flags = r.flags.map((f, i) => ({ ...f, id: i, done: false, text: f.line >= 0 ? source.split('\n')[f.line] ?? '' : '' }));
    const state = {
      title: r.title,
      artist: r.artist,
      key: r.key,
      bpm: r.bpm ?? '',
      timeSig: r.timeSig,
      category: '',
      instrument: '',
      target: libFile ? 'existing' : 'new',
      songId: libFile ? libFile.songId : '',
      arrangementId: libFile?.arrangementId || '',
      arrName: 'Original',
    };
    if (keep) {
      // Al rehacer con tipos de línea corregidos se conserva lo que la persona ya escribió.
      for (const k of ['category', 'instrument', 'target', 'songId', 'arrangementId', 'arrName']) state[k] = keep.state[k];
      for (const k of ['title', 'artist', 'key', 'bpm', 'timeSig']) if (String(keep.state[k] ?? '') !== String(keep.prev[k] ?? '')) state[k] = keep.state[k];
    }
    let handEdited = false;
    let moving = null; // { cs, ce, chord } mientras se mueve un acorde
    // La vista previa usa el mismo cifrado que el documento (latino si así venía).
    const latinCount = r.chords.filter((c) => T.parseChord(c)?.latin).length;
    const notation = latinCount > r.chords.length / 2 ? 'latin' : 'american';
    let dirty = true;
    let arrangements = [];
    const loadArrangements = async () => {
      arrangements = state.songId ? (await lib.getSong(ctx, state.songId)).arrangements : [];
      if (state.target === 'existing' && !arrangements.some((a) => a.id === state.arrangementId)) state.arrangementId = arrangements[0]?.id || '';
    };
    await loadArrangements();

    const keyOpts = (sel) => html`<option value="" ${sel ? '' : 'selected'}>Sin indicar</option>${[...T.KEY_CHOICES, ...T.KEY_CHOICES.map((k) => k + 'm')].map((k) => html`<option ${k === sel ? 'selected' : ''}>${k}</option>`)}`;

    mount(
      el,
      html`
      <div class="page-head" style="margin-bottom:14px">
        <div><h1>Revisar importación</h1>
          <p class="ellipsis">${file.name} · ${FORMAT_NAMES[ex.format] || ex.format} · leído con ${METHOD_NAMES[ex.method]}${ex.ocrConfidence != null ? ` (claridad ${Math.round(ex.ocrConfidence)}%)` : ''}</p></div>
        <div class="row"><button class="btn ghost" id="restart">Otro archivo</button><button class="btn primary" id="save">${ic('check', 16)}Guardar en la biblioteca</button></div>
      </div>

      <section class="card card-pad stack imp-meta">
        <div class="imp-grid">
          <label class="field imp-wide"><span>Título *</span><input class="input" id="m-title" value="${state.title}" placeholder="Nombre de la canción"></label>
          <label class="field"><span>Autor / artista</span><input class="input" id="m-artist" value="${state.artist}" placeholder="—"></label>
          <label class="field"><span>Tono</span><select class="input" id="m-key">${keyOpts(state.key)}</select>
            <small class="faint" id="key-src">${r.key ? 'Indicado en el documento' : r.suggestedKey ? html`El documento no lo dice. Por los acordes parece <button type="button" class="linkbtn" id="use-sug">${r.suggestedKey}</button> (sin confirmar).` : 'El documento no lo dice'}</small></label>
          <label class="field"><span>BPM</span><input class="input" id="m-bpm" type="number" min="20" max="320" value="${state.bpm}" placeholder="Sin indicar">
            <small class="faint">${r.bpm ? 'Indicado en el documento' : 'El documento no lo dice'}</small></label>
          <label class="field"><span>Compás</span><select class="input" id="m-ts"><option value="">Sin indicar</option>${lib.TIME_SIGS.map((t) => html`<option ${t === state.timeSig ? 'selected' : ''}>${t}</option>`)}</select>
            <small class="faint">${r.timeSig ? 'Indicado en el documento' : 'El documento no lo dice'}</small></label>
          <label class="field"><span>Categoría</span><select class="input" id="m-cat"><option value="">—</option>${categories.map((c) => html`<option>${c}</option>`)}</select></label>
        </div>
        <div class="imp-dest">
          <div class="row wrap" style="gap:14px">
            <label class="check"><input type="radio" name="tg" value="new" ${state.target === 'new' ? 'checked' : ''}>Canción nueva</label>
            <label class="check"><input type="radio" name="tg" value="existing" ${state.target === 'existing' ? 'checked' : ''} ${allSongs.length ? '' : 'disabled'}>Agregar a una canción existente</label>
          </div>
          <div class="imp-grid" id="dest"></div>
          <div class="faint small" id="dup"></div>
        </div>
        ${r.capo ? html`<div class="small muted">El documento indica capo ${r.capo}. Al ver el cifrado podrás cambiar entre «como se toca» y «como suena».</div>` : ''}
      </section>

      <div class="imp">
        <div class="imp-left">
          <div class="tabs" style="margin-bottom:10px"><button data-ot="orig" class="on">Original</button><button data-ot="lines">Por línea</button><button data-ot="text">Texto leído</button></div>
          <div class="card imp-orig" id="orig"></div>
        </div>
        <div class="imp-right">
          <section class="card card-pad imp-flags" id="flags"></section>
          <div class="ed-tools" style="margin:12px 0 8px">
            ${cp.SECTION_TYPES.map(([, label]) => html`<button class="chip" data-sec="${label}">+ ${label}</button>`)}
            <button class="chip" id="ins-cmt">+ Indicación</button>
          </div>
          <div class="tabs" style="margin-bottom:10px"><button data-et="view" class="on">Vista (toca para editar)</button><button data-et="src">Texto</button></div>
          <div class="faint small imp-tip" id="tip">Toca un acorde para cambiarlo, quitarlo o moverlo. Toca una letra para poner un acorde. Toca el nombre de una sección para cambiarla.</div>
          <div class="card chart-card" id="pv-wrap"><div class="chart editable" id="preview"></div></div>
          <textarea class="input ed-src" id="src" spellcheck="false" autocapitalize="off" autocomplete="off" hidden></textarea>
        </div>
      </div>`
    );

    if (r.capo && !/\{\s*capo\s*:/i.test(source)) source = `{capo: ${r.capo}}\n` + source;
    const ta = $('#src', el);
    ta.value = source;
    const preview = $('#preview', el);

    // ----- Original como referencia
    const showOriginal = async (which) => {
      const box = $('#orig', el);
      $$('[data-ot]', el).forEach((b) => b.classList.toggle('on', b.dataset.ot === which));
      if (which === 'lines') {
        const TYPES = [['lyrics', 'Letra'], ['chords', 'Acordes'], ['rhythm', 'Ritmo'], ['section', 'Sección'], ['comment', 'Indicación'], ['title', 'Título'], ['meta', 'Datos'], ['ignore', 'Ignorar']];
        mount(
          box,
          html`<div class="faint small" style="padding:10px 14px 4px">Así se leyó cada línea del archivo. Si alguna está mal, cambia su tipo y el cifrado se rehace.</div>
          <ul class="imp-lines">${ex.lines.map((l, i) =>
            l.text.trim()
              ? html`<li class="t-${types[i] || r.lineTypes[i]}${types[i] ? ' forced' : ''}"><select data-lt="${i}" aria-label="Tipo de línea">${TYPES.map(
                  ([v, n]) => html`<option value="${v}" ${(types[i] || r.lineTypes[i]) === v ? 'selected' : ''}>${n}</option>`
                )}</select><code>${l.text}</code></li>`
              : ''
          )}</ul>`
        );
        $$('[data-lt]', box).forEach(
          (sel) =>
            (sel.onchange = async () => {
              if (handEdited && !(await confirmDialog('Rehacer el cifrado', 'Se vuelve a armar el cifrado con los tipos de línea corregidos. Los cambios que hiciste a mano en el cifrado se pierden.', 'Rehacer'))) {
                sel.value = types[sel.dataset.lt] || r.lineTypes[sel.dataset.lt];
                return;
              }
              const nt = { ...types, [sel.dataset.lt]: sel.value };
              const scroll = box.scrollTop;
              const r2 = analyze(ex.lines, { origin: ex.origin, types: nt });
              await review(file, libFile, ex, r2, { types: nt, state, prev: r, tab: 'lines', scroll });
            })
        );
        return;
      }
      if (which === 'text') {
        const body = ex.lines.map((l) => (l.conf != null && l.conf < 60 ? `<mark title="Poco legible">${escapeHtml(l.text) || ' '}</mark>` : escapeHtml(l.text))).join('\n');
        mount(box, html`${ex.method !== 'texto' ? html`<div class="faint small" style="padding:10px 14px 0">Lo resaltado se leyó con poca claridad.</div>` : ''}<pre class="imp-raw">${raw(body)}</pre>`);
        return;
      }
      if (ex.format === 'image') {
        const url = URL.createObjectURL(file);
        mount(box, html`<img class="imp-img" src="${url}" alt="Original">`);
      } else if (ex.format === 'pdf') {
        mount(box, html`<div class="imp-pages" id="pages"><div class="faint small" style="padding:14px">Cargando páginas…</div></div>`);
        try {
          const pdfjs = await loadPdfJs();
          const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...PDF_OPTS });
          const doc = await task.promise;
          const pages = $('#pages', el);
          if (!pages) return task.destroy();
          pages.innerHTML = '';
          const w = Math.min(900, pages.clientWidth || 480) * Math.min(2, devicePixelRatio || 1);
          for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
            const page = await doc.getPage(p);
            const vp1 = page.getViewport({ scale: 1 });
            const vp = page.getViewport({ scale: w / vp1.width });
            const c = document.createElement('canvas');
            c.width = Math.round(vp.width);
            c.height = Math.round(vp.height);
            await page.render({ canvasContext: c.getContext('2d'), viewport: vp, canvas: c }).promise;
            pages.append(c);
          }
          if (doc.numPages > 20) pages.insertAdjacentHTML('beforeend', `<div class="faint small" style="padding:10px">Se muestran 20 de ${doc.numPages} páginas.</div>`);
          task.destroy();
        } catch (e) {
          mount($('#pages', el) || box, html`<div class="faint small" style="padding:14px">No se pudo mostrar el PDF: ${e.message}</div>`);
        }
      } else {
        mount(
          box,
          html`<div class="faint small" style="padding:10px 14px 0">Un documento de Word o de texto no se puede mostrar tal cual en el navegador; aquí está su contenido exactamente como viene en el archivo.</div>
          <pre class="imp-raw">${ex.lines.map((l) => l.text).join('\n')}</pre>`
        );
      }
    };
    $$('[data-ot]', el).forEach((b) => (b.onclick = () => showOriginal(b.dataset.ot)));
    showOriginal(keep?.tab || 'orig').then(() => keep?.scroll && $('#orig', el) && ($('#orig', el).scrollTop = keep.scroll));

    // ----- Datos y destino
    const renderDest = async () => {
      const dest = $('#dest', el);
      if (state.target === 'new') {
        mount(
          dest,
          html`<label class="field"><span>Nombre del arreglo</span><input class="input" id="d-arr" value="${state.arrName}"></label>
          <label class="field"><span>Instrumento del cifrado</span><input class="input" id="d-inst" list="imp-inst" value="${state.instrument}" placeholder="General"></label>
          <datalist id="imp-inst">${INSTRUMENT_SUGGESTIONS.map((i) => html`<option>${i}</option>`)}</datalist>`
        );
      } else {
        mount(
          dest,
          html`<label class="field imp-wide"><span>Canción</span><select class="input" id="d-song">${allSongs.map((s) => html`<option value="${s.id}" ${s.id === state.songId ? 'selected' : ''}>${s.title}${s.artist ? ` — ${s.artist}` : ''}</option>`)}</select></label>
          <label class="field"><span>Arreglo</span><select class="input" id="d-arrsel">${arrangements.map((a) => html`<option value="${a.id}" ${a.id === state.arrangementId ? 'selected' : ''}>${a.name}${a.key ? ` (${a.key})` : ''}</option>`)}<option value="__new" ${state.arrangementId === '__new' ? 'selected' : ''}>Nuevo arreglo…</option></select></label>
          ${state.arrangementId === '__new' ? html`<label class="field"><span>Nombre del nuevo arreglo</span><input class="input" id="d-arr" value="${state.arrName === 'Original' ? '' : state.arrName}" placeholder="Ejemplo: Acústico, En vivo"></label>` : ''}
          <label class="field"><span>Instrumento del cifrado</span><input class="input" id="d-inst" list="imp-inst" value="${state.instrument}" placeholder="General"></label>
          <datalist id="imp-inst">${INSTRUMENT_SUGGESTIONS.map((i) => html`<option>${i}</option>`)}</datalist>`
        );
        $('#d-song', el).onchange = async (e) => {
          state.songId = e.target.value;
          state.arrangementId = '';
          await loadArrangements();
          renderDest();
        };
        $('#d-arrsel', el).onchange = (e) => {
          state.arrangementId = e.target.value;
          renderDest();
        };
      }
      const arrIn = $('#d-arr', el);
      if (arrIn) arrIn.oninput = () => (state.arrName = arrIn.value);
      $('#d-inst', el).oninput = (e) => (state.instrument = e.target.value);
      checkDup();
    };
    const checkDup = () => {
      const box = $('#dup', el);
      const t = lib.normalizeText(state.title).trim();
      const same = state.target === 'new' && t && allSongs.find((s) => lib.normalizeText(s.title).trim() === t);
      if (!same) return mount(box, html``);
      mount(box, html`Ya existe «${same.title}» en la biblioteca. <button type="button" class="linkbtn" id="to-existing">Agregarlo como arreglo de esa canción</button>`);
      $('#to-existing', el).onclick = async () => {
        state.target = 'existing';
        state.songId = same.id;
        state.arrangementId = '__new';
        state.arrName = 'Importado';
        $$('input[name=tg]', el).forEach((x) => (x.checked = x.value === 'existing'));
        await loadArrangements();
        renderDest();
      };
    };
    $$('input[name=tg]', el).forEach(
      (x) =>
        (x.onchange = async () => {
          state.target = x.value;
          if (state.target === 'existing' && !state.songId) state.songId = allSongs[0]?.id || '';
          await loadArrangements();
          renderDest();
        })
    );
    $('#m-title', el).oninput = (e) => {
      state.title = e.target.value;
      checkDup();
    };
    $('#m-artist', el).oninput = (e) => (state.artist = e.target.value);
    $('#m-key', el).onchange = (e) => ((state.key = e.target.value), renderPreview());
    $('#m-bpm', el).oninput = (e) => (state.bpm = e.target.value);
    $('#m-ts', el).onchange = (e) => (state.timeSig = e.target.value);
    $('#m-cat', el).onchange = (e) => (state.category = e.target.value);
    const sug = $('#use-sug', el);
    if (sug)
      sug.onclick = () => {
        state.key = r.suggestedKey;
        $('#m-key', el).value = r.suggestedKey;
        $('#key-src', el).textContent = `Elegido por ti (sugerencia por acordes: ${r.suggestedKey})`;
        renderPreview();
      };
    renderDest();

    // ----- Puntos a revisar
    const renderFlags = () => {
      const box = $('#flags', el);
      const open = flags.filter((f) => !f.done && f.kind !== 'info').length;
      mount(
        box,
        html`<div class="row" style="justify-content:space-between;margin-bottom:${flags.length ? 10 : 0}px">
          <b>${open ? `Revisar (${open})` : html`<span class="row" style="gap:6px;color:var(--ok)">${ic('circle-check', 18)}Nada pendiente</span>`}</b>
          <span class="faint small">${r.sections.length} secciones · ${r.chords.length} acordes distintos</span></div>
        ${flags.length
          ? html`<ul class="imp-flag-list">${flags.map(
              (f) => html`<li class="${f.done ? 'done' : ''} k-${f.kind}">
                <span class="tag">${KIND_LABEL[f.kind] || f.kind}</span>
                <span class="grow">${f.msg}${f.line >= 0 && f.text ? html` <button type="button" class="linkbtn" data-goto="${f.id}">Ver</button>` : ''}</span>
                ${f.kind === 'info' ? '' : html`<label class="check small"><input type="checkbox" data-done="${f.id}" ${f.done ? 'checked' : ''}>Listo</label>`}
              </li>`
            )}</ul>`
          : ''}`
      );
      $$('[data-done]', box).forEach(
        (c) =>
          (c.onchange = () => {
            flags.find((f) => f.id === Number(c.dataset.done)).done = c.checked;
            renderFlags();
          })
      );
      $$('[data-goto]', box).forEach((b) => (b.onclick = () => gotoFlag(flags.find((f) => f.id === Number(b.dataset.goto)))));
    };
    const lineStartOf = (f) => {
      const lines = source.split('\n');
      let idx = f.text ? lines.indexOf(f.text) : -1;
      if (idx < 0) idx = Math.min(f.line, lines.length - 1);
      let off = 0;
      for (let i = 0; i < idx; i++) off += lines[i].length + 1;
      return { off, len: (lines[idx] || '').length };
    };
    const gotoFlag = (f) => {
      const { off, len } = lineStartOf(f);
      // En la vista: resaltar la línea; en texto: seleccionarla.
      const target = [...preview.querySelectorAll('[data-ls],[data-sec],.cl-chords [data-cs]')].find((n) => {
        const s = Number(n.dataset.ls ?? n.dataset.sec ?? n.dataset.cs);
        return s >= off && s <= off + Math.max(len, 0);
      });
      const node = target?.closest('.cl') || target;
      if (node && !$('#pv-wrap', el).hidden) {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        node.classList.add('imp-hl');
        setTimeout(() => node.classList.remove('imp-hl'), 1800);
      } else {
        ta.focus();
        ta.setSelectionRange(off, off + len);
      }
    };
    renderFlags();

    // ----- Vista previa editable
    const renderPreview = () => {
      const model = cp.parse(source);
      preview.setAttribute('style', styleVars(DEFAULT_STYLE));
      preview.innerHTML = chartHTML(model, { key: state.key, notation, spelling: 'auto', editable: true });
      fitLines(preview);
      preview.classList.toggle('moving', Boolean(moving));
    };
    const change = (next) => {
      source = next;
      if (ta.value !== next) ta.value = next;
      dirty = true;
      handEdited = true;
      renderPreview();
    };
    ta.addEventListener('input', () => change(ta.value));
    $$('[data-et]', el).forEach(
      (b) =>
        (b.onclick = () => {
          const src = b.dataset.et === 'src';
          $$('[data-et]', el).forEach((x) => x.classList.toggle('on', x === b));
          ta.hidden = !src;
          $('#pv-wrap', el).hidden = src;
          $('#tip', el).hidden = src;
        })
    );

    preview.addEventListener('click', async (e) => {
      const sec = e.target.closest('[data-sec]');
      if (sec && !moving) return editSection(Number(sec.dataset.sec));
      const ch = e.target.closest('[data-cs]');
      if (ch && !moving) {
        const cs = Number(ch.dataset.cs);
        const ce = Number(ch.dataset.ce);
        const inLine = Boolean(ch.dataset.line);
        const res = await chordAction(ch.dataset.chord, !inLine);
        if (!res || typeof res !== 'object') return;
        if (res.action === 'remove') change(source.slice(0, cs) + source.slice(ce));
        else if (res.action === 'set') change(source.slice(0, cs) + (inLine ? res.value : `[${res.value}]`) + source.slice(ce));
        else if (res.action === 'move') {
          moving = { cs, ce, chord: ch.dataset.chord };
          $('#tip', el).textContent = `Toca la letra donde va ${moving.chord}. (Esc para cancelar)`;
          renderPreview();
        }
        return;
      }
      const w = e.target.closest('[data-off]');
      if (!w) return;
      const off = Number(w.dataset.off);
      if (moving) {
        const { cs, ce, chord } = moving;
        moving = null;
        $('#tip', el).textContent = 'Toca un acorde para cambiarlo, quitarlo o moverlo. Toca una letra para poner un acorde. Toca el nombre de una sección para cambiarla.';
        if (off >= cs && off <= ce) return renderPreview();
        const without = source.slice(0, cs) + source.slice(ce);
        const at = off > cs ? off - (ce - cs) : off;
        change(without.slice(0, at) + `[${chord}]` + without.slice(at));
        return;
      }
      const res = await letterAction(state.key);
      if (!res || typeof res !== 'object') return;
      if (res.action === 'chord') change(source.slice(0, off) + `[${res.value}]` + source.slice(off));
      else if (res.action === 'section') {
        const ls = source.lastIndexOf('\n', off - 1) + 1;
        const before = source.slice(0, ls);
        const pad = before && !before.endsWith('\n\n') ? '\n' : '';
        change(before + pad + `[${res.value}]\n` + source.slice(ls));
      }
    });
    addEventListener('keydown', function esc(e) {
      if (!document.body.contains(preview)) return removeEventListener('keydown', esc);
      if (e.key === 'Escape' && moving) {
        moving = null;
        renderPreview();
      }
    });

    const editSection = async (start) => {
      const end = source.indexOf('\n', start);
      const line = source.slice(start, end < 0 ? source.length : end);
      const current = line.trim().replace(/^\[|\]$/g, '').replace(/^\{\s*\w+\s*:?\s*|\s*\}$/g, '');
      let removed = false;
      const value = await modal({
        title: 'Sección',
        submit: 'Aceptar',
        body: html`<label class="field"><span>Nombre</span><input class="input" name="n" value="${current}"></label>
          <div class="ed-tools" style="margin-top:10px">${cp.SECTION_TYPES.map(([, l]) => html`<button type="button" class="chip" data-pick="${l}">${l}</button>`)}</div>
          <button type="button" class="btn danger sm" id="rm" style="margin-top:12px">${ic('trash-2', 14)}Quitar encabezado (la letra se une a la sección anterior)</button>`,
        onOpen: (f) => {
          $$('[data-pick]', f).forEach((b) => (b.onclick = () => (f.elements.n.value = b.dataset.pick)));
          $('#rm', f).onclick = () => {
            removed = true;
            f.requestSubmit();
          };
        },
        onSubmit: (f) => ({ v: removed ? '' : f.elements.n.value.trim() }),
      });
      if (!value || typeof value !== 'object') return;
      const lineEnd = end < 0 ? source.length : end + 1;
      if (value.v === '') change(source.slice(0, start) + source.slice(lineEnd));
      else change(source.slice(0, start) + `[${value.v}]` + source.slice(end < 0 ? source.length : end));
    };

    $$('[data-sec]', el.querySelector('.ed-tools')).forEach(
      (b) =>
        (b.onclick = () => {
          // Al final del cifrado (o en el cursor si se está editando el texto).
          const s = !ta.hidden ? ta.selectionStart : source.length;
          const ls = source.lastIndexOf('\n', s - 1) + 1;
          const before = source.slice(0, ls);
          const pad = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
          change(before + pad + `[${b.dataset.sec}]\n` + source.slice(ls));
        })
    );
    $('#ins-cmt', el).onclick = async () => {
      const t = await askText('Indicación musical', 'Ejemplo: Subir intensidad, Repetir 2 veces');
      if (!t) return;
      const s = !ta.hidden ? ta.selectionStart : source.length;
      const ls = source.lastIndexOf('\n', s - 1) + 1;
      change(source.slice(0, ls) + `{c: ${t}}\n` + source.slice(ls));
    };
    renderPreview();

    // ----- Guardar
    $('#restart', el).onclick = async () => {
      if (dirty && !(await confirmDialog('Descartar importación', 'Se perderán los cambios de esta revisión.', 'Descartar'))) return;
      pick();
    };
    $('#save', el).onclick = async () => {
      const btn = $('#save', el);
      const title = state.title.trim();
      if (!title && state.target === 'new') return toast('Escribe el título de la canción.', 'error');
      const pending = flags.filter((f) => !f.done && f.kind !== 'info').length;
      if (pending && !(await modal({ title: 'Quedan puntos sin revisar', submit: 'Guardar de todos modos', body: html`<p class="muted" style="margin:0">Hay ${pending} punto${pending > 1 ? 's' : ''} marcado${pending > 1 ? 's' : ''} para revisión. Puedes guardarlo así y corregirlo después en el editor de cifrado.</p>` }))) return;
      btn.disabled = true;
      try {
        const bpm = state.bpm === '' ? null : Number(state.bpm);
        const model = cp.parse(source);
        let songId = state.songId;
        let arrangementId = state.arrangementId;
        if (state.target === 'new') {
          const song = await lib.createSong(ctx, {
            title,
            artist: state.artist,
            originalKey: state.key,
            bpm,
            timeSig: state.timeSig,
            category: state.category,
            lyrics: cp.toLyrics(model),
            directorNotes: r.notes ? `Del documento importado:\n${r.notes}` : '',
          });
          songId = song.id;
          const arr = (await lib.getSong(ctx, songId)).arrangements[0];
          arrangementId = arr.id;
          const name = (state.arrName || '').trim() || 'Original';
          if (name !== arr.name) await lib.updateArrangement(ctx, arr.id, { name }, arr.version);
        } else {
          if (!songId) throw new Error('Elige la canción.');
          const { song } = await lib.getSong(ctx, songId);
          const patch = {};
          if (state.category && !song.category) patch.category = state.category;
          if (state.artist && !song.artist) patch.artist = state.artist;
          if (Object.keys(patch).length) await lib.updateSong(ctx, songId, patch, song.version);
          if (arrangementId === '__new' || !arrangementId) {
            const name = (state.arrName || '').trim();
            if (!name || name === 'Original') throw new Error('Escribe el nombre del nuevo arreglo.');
            const arr = await lib.createArrangement(ctx, songId, { name, key: state.key, bpm, timeSig: state.timeSig });
            arrangementId = arr.id;
          } else {
            const arr = arrangements.find((a) => a.id === arrangementId);
            const ap = {};
            if (state.key && !arr.key) ap.key = state.key;
            if (bpm && !arr.bpm) ap.bpm = bpm;
            if (state.timeSig && !arr.timeSig) ap.timeSig = state.timeSig;
            if (Object.keys(ap).length) await lib.updateArrangement(ctx, arr.id, ap, arr.version);
          }
        }
        // El archivo original queda en la canción como referencia.
        let fileId = libFile?.id || null;
        if (!fileId || libFile.songId !== songId) fileId = (await lib.addFile(ctx, songId, file, { arrangementId })).id;
        const chart = await charts.createChart(ctx, {
          songId,
          arrangementId,
          instrument: state.instrument,
          source,
          key: state.key,
          origin: { fileId, fileName: file.name, format: ex.format, method: ex.method, pending },
        });
        dirty = false;
        await disposeOcr();
        toast('Canción importada');
        go(`/cancion/${songId}/cifrado/${chart.id}`);
      } catch (e) {
        showError(e);
      } finally {
        btn.disabled = false;
      }
    };
  };

  if (fromFileId) {
    try {
      const f = await lib.getFileMeta(ctx, fromFileId);
      const blob = await lib.getFileBlob(ctx, fromFileId);
      run(new File([blob], f.name, { type: f.mime || blob.type }), f);
    } catch (e) {
      mount(el, html`<div class="empty">${e.message}</div>`);
    }
  } else pick();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Acciones sobre un acorde: cambiar, quitar o mover. */
function chordAction(current, canMove) {
  let action = 'set';
  return modal({
    title: 'Acorde',
    submit: 'Cambiar',
    body: html`<input class="input mono" name="c" value="${current}" autocapitalize="off" autocomplete="off">
      <div class="faint small" id="chk" style="margin-top:8px">&nbsp;</div>
      <div class="row wrap" style="gap:8px;margin-top:12px">
        ${canMove ? html`<button type="button" class="btn sm" id="mv">${ic('move', 14)}Mover a otra sílaba</button>` : ''}
        <button type="button" class="btn danger sm" id="rm">${ic('trash-2', 14)}Quitar</button>
      </div>`,
    onOpen: (f) => {
      const inp = f.elements.c;
      const show = () => ($('#chk', f).textContent = !inp.value.trim() ? ' ' : T.parseChord(inp.value) ? 'Acorde reconocido' : 'No es un acorde reconocido (se mostrará como nota).');
      inp.addEventListener('input', show);
      inp.select();
      show();
      $('#rm', f).onclick = () => {
        action = 'remove';
        f.requestSubmit();
      };
      const mv = $('#mv', f);
      if (mv)
        mv.onclick = () => {
          action = 'move';
          f.requestSubmit();
        };
    },
    onSubmit: (f) => {
      if (action !== 'set') return { action };
      const v = f.elements.c.value.trim();
      return v ? { action: 'set', value: v } : { action: 'remove' };
    },
  });
}

/** Al tocar una letra: poner un acorde o empezar una sección en esa línea. */
function letterAction(key) {
  let section = null;
  const pal = diatonic(key);
  return modal({
    title: 'Poner acorde',
    submit: 'Poner',
    body: html`<input class="input mono" name="c" placeholder="D, Bm7, G/B, Sol, Fa#m…" autocapitalize="off" autocomplete="off">
      ${pal.length ? html`<div class="ed-tools" style="margin-top:10px">${pal.map((c) => html`<button type="button" class="chip" data-c="${c}">${c}</button>`)}</div>` : ''}
      <div class="faint small" style="margin:14px 0 6px">O empezar una sección en esta línea:</div>
      <div class="ed-tools">${cp.SECTION_TYPES.map(([, l]) => html`<button type="button" class="chip" data-s="${l}">${l}</button>`)}</div>`,
    onOpen: (f) => {
      $$('[data-c]', f).forEach(
        (b) =>
          (b.onclick = () => {
            f.elements.c.value = b.dataset.c;
            f.requestSubmit();
          })
      );
      $$('[data-s]', f).forEach(
        (b) =>
          (b.onclick = () => {
            section = b.dataset.s;
            f.requestSubmit();
          })
      );
    },
    onSubmit: (f) => {
      if (section) return { action: 'section', value: section };
      const v = f.elements.c.value.trim();
      return v ? { action: 'chord', value: v } : { action: 'none' };
    },
  });
}
