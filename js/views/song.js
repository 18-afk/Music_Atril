// Ficha de canción (arreglos, letra, archivos, notas) y formulario de canción.
import * as lib from '../library/songs.js';
import { ACCEPT, KIND_NAMES, formatBytes } from '../library/files.js';
import { can, LEVEL } from '../core/permissions.js';
import * as db from '../core/db.js';
import { html, ic, mount, $, $$, modal, confirmDialog, formData, toast, showError, fmtDate, fmtDuration } from '../ui/dom.js';
import { go } from '../main.js';
import { chartPanel } from './chart.js';

const KIND_ICON = { pdf: 'file-text', midi: 'file-music', musicxml: 'file-music', audio: 'file-audio', video: 'file-video', image: 'image', document: 'file-text' };
let lastTab = 'chart';

export async function songView(el, [id], { ctx }) {
  let data;
  try {
    data = await lib.getSong(ctx, id);
  } catch (e) {
    mount(el, html`<div class="empty">${e.message} <a href="#/biblioteca" style="color:var(--gold)">Volver a la biblioteca</a></div>`);
    return;
  }
  const { song, arrangements, files } = data;
  const canEdit = can(ctx.membership, ctx.church, 'library', LEVEL.edit);
  const canDelete = can(ctx.membership, ctx.church, 'library', LEVEL.manage);
  const updater = await db.get('users', song.updatedBy);

  mount(
    el,
    html`
    <a class="small muted row" href="#/biblioteca" style="gap:4px;margin-bottom:16px">${ic('chevron-left', 16)}Biblioteca</a>
    <div class="song-hero">
      <div class="cover">${song.originalKey || '♪'}</div>
      <div class="grow">
        <h1>${song.title}</h1>
        <p class="muted" style="margin:4px 0 10px">${[song.author && `Autor: ${song.author}`, song.composer && `Compositor: ${song.composer}`, song.artist, song.album].filter(Boolean).join(' · ') || 'Sin autor'}</p>
        <div class="row wrap" style="gap:6px">${(song.tags || []).map((t) => html`<span class="tag">${t}</span>`)}</div>
      </div>
      <div class="row">
        ${can(ctx.membership, ctx.church, 'rehearsal', LEVEL.view) ? html`<a class="btn primary" href="#/ensayo/${song.id}">${ic('audio-waveform', 16)}Ensayar</a>` : ''}
        ${canEdit ? html`<a class="btn" href="#/cancion/${song.id}/editar">${ic('pencil', 16)}Editar</a>` : ''}
        ${canDelete ? html`<button class="btn icon danger" id="del" aria-label="Eliminar canción">${ic('trash-2', 16)}</button>` : ''}
      </div>
    </div>
    <div class="meta-grid" style="margin-bottom:24px">
      <div><div class="k">Tono original</div><div class="v mono">${song.originalKey || '—'}</div></div>
      <div><div class="k">BPM</div><div class="v mono">${song.bpm ?? '—'}</div></div>
      <div><div class="k">Compás</div><div class="v mono">${song.timeSig || '—'}</div></div>
      <div><div class="k">Duración</div><div class="v mono">${fmtDuration(song.durationSec)}</div></div>
      <div><div class="k">Categoría</div><div class="v">${song.category || '—'}</div></div>
      <div><div class="k">Versión</div><div class="v mono">v${song.version}</div></div>
    </div>
    <div class="tabs">
      <button data-tab="chart">Cifrado</button>
      <button data-tab="arr">Arreglos (${arrangements.length})</button>
      <button data-tab="lyr">Letra</button>
      <button data-tab="files">Archivos (${files.length})</button>
      <button data-tab="notes">Notas</button>
    </div>
    <div id="tab"></div>
    <p class="faint small" style="margin-top:24px">Creada el ${fmtDate(song.createdAt)} · última modificación ${fmtDate(song.updatedAt)}${updater ? ` por ${updater.name}` : ''}${song.ccli ? ` · CCLI ${song.ccli}` : ''}</p>`
  );

  const tabs = {
    chart: () => html`<div id="chart-panel"></div>`,
    arr: () => arrangementsTab(ctx, song, arrangements, files, canEdit),
    lyr: () =>
      html`<section class="card card-pad">${song.lyrics ? html`<pre class="lyrics">${song.lyrics}</pre>` : html`<div class="empty">Sin letra. ${canEdit ? 'Agrégala desde Editar.' : ''}</div>`}</section>`,
    files: () => filesTab(song, arrangements, files, canEdit),
    notes: () =>
      html`<div class="grid-2" style="align-items:start">
        <section class="card card-pad"><h3 class="faint" style="margin-bottom:8px">Notas del director</h3>${song.directorNotes ? html`<pre class="lyrics" style="font-size:15px">${song.directorNotes}</pre>` : html`<p class="faint">Sin notas.</p>`}</section>
        <section class="card card-pad"><h3 class="faint" style="margin-bottom:8px">Descripción</h3>${song.description ? html`<pre class="lyrics" style="font-size:15px">${song.description}</pre>` : html`<p class="faint">Sin descripción.</p>`}</section>
      </div>`,
  };
  const show = (k) => {
    lastTab = k;
    $$('[data-tab]', el).forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
    mount($('#tab', el), tabs[k]());
    if (k === 'arr') bindArrangements(el, ctx, song, arrangements);
    if (k === 'files') bindFiles(el, ctx, song);
    if (k === 'chart') chartPanel($('#chart-panel', el), ctx, song, arrangements).catch(showError);
  };
  $$('[data-tab]', el).forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  show(tabs[lastTab] ? lastTab : 'arr');

  const del = $('#del', el);
  if (del)
    del.onclick = async () => {
      if (!(await confirmDialog('Eliminar canción', `Se eliminará «${song.title}» con sus ${arrangements.length} arreglos y ${files.length} archivos. No se puede deshacer.`))) return;
      try {
        await lib.deleteSong(ctx, song.id);
        toast('Canción eliminada');
        go('/biblioteca');
      } catch (e) {
        showError(e);
      }
    };
}

// ---------- Arreglos ----------

function arrangementsTab(ctx, song, arrangements, files, canEdit) {
  return html`<section class="card">
    <div class="card-head"><h2>Arreglos</h2>${canEdit ? html`<button class="btn sm" id="new-arr">${ic('plus', 14)}Nuevo arreglo</button>` : ''}</div>
    ${arrangements.map((a) => {
      const n = files.filter((f) => f.arrangementId === a.id).length;
      return html`<div class="arr">
        <div class="row">
          <span class="key-badge">${a.key || '—'}</span>
          <div class="grow"><b>${a.name}</b><div class="faint small">${[a.bpm && `${a.bpm} BPM`, a.timeSig, n && `${n} archivo${n > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</div></div>
          ${canEdit ? html`<button class="btn icon ghost sm" data-edit="${a.id}" aria-label="Editar arreglo">${ic('pencil', 16)}</button>` : ''}
          ${canEdit && arrangements.length > 1 ? html`<button class="btn icon ghost sm danger" data-del="${a.id}" aria-label="Eliminar arreglo">${ic('trash-2', 16)}</button>` : ''}
        </div>
        ${a.structure?.length ? html`<div class="structure">${a.structure.map((s) => html`<span class="sec ${/coro/i.test(s) ? 'coro' : ''}">${s}</span>`)}</div>` : ''}
        ${a.notes ? html`<p class="muted small" style="margin:10px 0 0;white-space:pre-wrap">${a.notes}</p>` : ''}
      </div>`;
    })}
  </section>`;
}

function arrangementForm(song, a = {}) {
  return html`<div class="stack">
    <label class="field"><span>Nombre</span><input class="input" name="name" value="${a.name || ''}" placeholder="Acústica, Congregacional, Completa…" list="arr-names" required>
      <datalist id="arr-names"><option>Acústica</option><option>Congregacional</option><option>Completa</option><option>Instrumental</option><option>Especial</option></datalist></label>
    <div class="grid-3">
      <label class="field"><span>Tonalidad</span><select class="input" name="key"><option value="">—</option>${lib.ALL_KEYS.map((k) => html`<option ${(a.key ?? song.originalKey) === k ? 'selected' : ''}>${k}</option>`)}</select></label>
      <label class="field"><span>BPM</span><input class="input" name="bpm" type="number" inputmode="decimal" value="${a.bpm ?? song.bpm ?? ''}"></label>
      <label class="field"><span>Compás</span><select class="input" name="timeSig"><option value="">Sin indicar</option>${lib.TIME_SIGS.map((t) => html`<option ${(a.timeSig || song.timeSig) === t ? 'selected' : ''}>${t}</option>`)}</select></label>
    </div>
    <label class="field"><span>Estructura (separada por comas)</span><textarea class="input" name="structure" rows="2" placeholder="Intro, Verso 1, Coro, Verso 2, Coro, Puente, Coro, Final">${(a.structure || []).join(', ')}</textarea></label>
    <div class="row wrap" style="gap:6px">${lib.SECTION_TYPES.map((s) => html`<button type="button" class="chip" data-sec="${s}">+ ${s}</button>`)}</div>
    <label class="field"><span>Notas del arreglo</span><textarea class="input" name="notes" rows="3">${a.notes || ''}</textarea></label>
  </div>`;
}

function readArrangement(form) {
  const d = formData(form);
  d.structure = d.structure.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  return d;
}

function bindSectionChips(form) {
  $$('[data-sec]', form).forEach(
    (b) =>
      (b.onclick = () => {
        const ta = form.elements.structure;
        const cur = ta.value.trim().replace(/,\s*$/, '');
        const base = b.dataset.sec;
        const count = (cur.match(new RegExp(`\\b${base}\\b`, 'g')) || []).length;
        const label = ['Verso', 'Coro', 'Puente', 'Pre-coro'].includes(base) && count ? `${base} ${count + 1}` : base;
        ta.value = cur ? `${cur}, ${label}` : label;
      })
  );
}

function bindArrangements(el, ctx, song, arrangements) {
  const reload = () => songView(el, [song.id], { ctx });
  const nb = $('#new-arr', el);
  if (nb)
    nb.onclick = async () => {
      const ok = await modal({
        title: 'Nuevo arreglo',
        body: arrangementForm(song),
        submit: 'Crear arreglo',
        onOpen: bindSectionChips,
        onSubmit: (f) => lib.createArrangement(ctx, song.id, readArrangement(f)),
      });
      if (ok) reload();
    };
  $$('[data-edit]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        const a = arrangements.find((x) => x.id === b.dataset.edit);
        const ok = await modal({
          title: `Editar «${a.name}»`,
          body: arrangementForm(song, a),
          onOpen: bindSectionChips,
          onSubmit: (f) => lib.updateArrangement(ctx, a.id, readArrangement(f), a.version),
        });
        if (ok) reload();
      })
  );
  $$('[data-del]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        const a = arrangements.find((x) => x.id === b.dataset.del);
        if (!(await confirmDialog('Eliminar arreglo', `Se eliminará el arreglo «${a.name}» y sus archivos.`))) return;
        try {
          await lib.deleteArrangement(ctx, a.id);
          reload();
        } catch (e) {
          showError(e);
        }
      })
  );
}

// ---------- Archivos ----------

function filesTab(song, arrangements, files, canEdit) {
  const arrName = (id) => arrangements.find((a) => a.id === id)?.name;
  return html`<section class="card">
    ${canEdit
      ? html`<div style="padding:16px 20px;border-bottom:1px solid var(--line)">
        <div class="row wrap" style="margin-bottom:12px">
          <span class="small muted">Asignar a:</span>
          <select class="input" id="file-arr" style="width:auto;height:34px"><option value="">Toda la canción</option>${arrangements.map((a) => html`<option value="${a.id}">${a.name}</option>`)}</select>
        </div>
        <label class="drop" id="drop">${ic('upload', 22)}<div style="margin-top:6px">Arrastra archivos o toca para elegir</div>
          <div class="faint small">PDF, MIDI, MusicXML, MP3, WAV, M4A, video, imágenes o documentos (Word, TXT)</div>
          <input type="file" id="file-in" multiple accept="${ACCEPT}" hidden></label>
      </div>`
      : ''}
    ${files.length
      ? html`<ul class="list">${files
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
          .map(
            (f) => html`<li class="file-row">${ic(KIND_ICON[f.kind] || 'file-text', 20)}
              <div class="grow"><div class="ellipsis" style="font-weight:500">${f.name}</div>
                <div class="faint small">${KIND_NAMES[f.kind]} · ${formatBytes(f.size)}${f.arrangementId ? ` · ${arrName(f.arrangementId) || ''}` : ''}</div></div>
              ${canEdit && ['pdf', 'image', 'document'].includes(f.kind) ? html`<a class="btn sm" href="#/importar?file=${f.id}" title="Leer el archivo y convertirlo en un cifrado editable">${ic('wand-sparkles', 15)}<span class="hide-sm">Reconstruir cifrado</span></a>` : ''}
              ${f.kind === 'pdf' || f.kind === 'image' ? html`<a class="btn sm" href="#/atril/file:${f.id}">${ic('book-open', 15)}<span class="hide-sm">Atril</span></a>` : ''}
              <button class="btn icon ghost sm" data-open="${f.id}" aria-label="Abrir">${ic(f.kind === 'audio' ? 'activity' : 'eye', 16)}</button>
              <button class="btn icon ghost sm" data-dl="${f.id}" data-name="${f.name}" aria-label="Descargar">${ic('download', 16)}</button>
              ${canEdit ? html`<button class="btn icon ghost sm danger" data-fdel="${f.id}" aria-label="Eliminar">${ic('trash-2', 16)}</button>` : ''}
            </li>`
          )}</ul>`
      : html`<div class="empty">${ic('file-text', 26)}Sin archivos adjuntos.</div>`}
    <div id="preview"></div>
  </section>`;
}

function bindFiles(el, ctx, song) {
  const reload = () => songView(el, [song.id], { ctx });
  const input = $('#file-in', el);
  const drop = $('#drop', el);
  const upload = async (list) => {
    const arrangementId = $('#file-arr', el).value || null;
    let ok = 0;
    for (const f of list) {
      try {
        await lib.addFile(ctx, song.id, f, { arrangementId });
        ok++;
      } catch (e) {
        showError(e);
      }
    }
    if (ok) {
      toast(`${ok} archivo${ok > 1 ? 's' : ''} guardado${ok > 1 ? 's' : ''}`);
      reload();
    }
  };
  if (input) {
    input.onchange = () => upload([...input.files]);
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      upload([...e.dataTransfer.files]);
    });
  }
  $$('[data-dl]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        const blob = await lib.getFileBlob(ctx, b.dataset.dl);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = b.dataset.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_');
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      })
  );
  $$('[data-open]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        const blob = await lib.getFileBlob(ctx, b.dataset.open);
        const url = URL.createObjectURL(blob);
        const pv = $('#preview', el);
        const kind = b.closest('li').querySelector('.faint').textContent.split(' · ')[0];
        if (kind === 'Audio') mount(pv, html`<div style="padding:16px 20px;border-top:1px solid var(--line)"><audio controls autoplay src="${url}" style="width:100%"></audio></div>`);
        else if (kind === 'Video') mount(pv, html`<div style="padding:16px 20px;border-top:1px solid var(--line)"><video controls src="${url}" style="width:100%;border-radius:10px"></video></div>`);
        else if (kind === 'Imagen') mount(pv, html`<div style="padding:16px 20px;border-top:1px solid var(--line)"><img src="${url}" style="max-width:100%;border-radius:10px"></div>`);
        else window.open(url, '_blank');
      })
  );
  $$('[data-fdel]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        if (!(await confirmDialog('Eliminar archivo', 'El archivo se eliminará de la biblioteca.'))) return;
        try {
          await lib.deleteFile(ctx, b.dataset.fdel);
          reload();
        } catch (e) {
          showError(e);
        }
      })
  );
}

// ---------- Formulario de canción ----------

export async function songFormView(el, [id], { ctx }) {
  if (!can(ctx.membership, ctx.church, 'library', LEVEL.edit)) {
    mount(el, html`<div class="empty">No tienes permiso para editar la biblioteca.</div>`);
    return;
  }
  const song = id ? (await lib.getSong(ctx, id)).song : { timeSig: '4/4', tags: [] };
  const v = (k) => song[k] ?? '';
  mount(
    el,
    html`
    <a class="small muted row" href="${id ? `#/cancion/${id}` : '#/biblioteca'}" style="gap:4px;margin-bottom:16px">${ic('chevron-left', 16)}${id ? song.title : 'Biblioteca'}</a>
    <div class="page-head"><h1>${id ? 'Editar canción' : 'Nueva canción'}</h1></div>
    <form id="f" class="stack" novalidate style="max-width:880px">
      <section class="card card-pad stack">
        <h2>Información general</h2>
        <label class="field"><span>Nombre *</span><input class="input" name="title" value="${v('title')}" required></label>
        <div class="grid-2">
          <label class="field"><span>Autor</span><input class="input" name="author" value="${v('author')}"></label>
          <label class="field"><span>Compositor</span><input class="input" name="composer" value="${v('composer')}"></label>
          <label class="field"><span>Artista</span><input class="input" name="artist" value="${v('artist')}"></label>
          <label class="field"><span>Álbum</span><input class="input" name="album" value="${v('album')}"></label>
        </div>
        <div class="grid-4">
          <label class="field"><span>Tonalidad original</span><select class="input" name="originalKey"><option value="">—</option>${lib.ALL_KEYS.map((k) => html`<option ${song.originalKey === k ? 'selected' : ''}>${k}</option>`)}</select></label>
          <label class="field"><span>BPM</span><input class="input" name="bpm" type="number" inputmode="decimal" min="20" max="320" value="${v('bpm')}"></label>
          <label class="field"><span>Compás</span><select class="input" name="timeSig"><option value="">Sin indicar</option>${lib.TIME_SIGS.map((t) => html`<option ${song.timeSig === t ? 'selected' : ''}>${t}</option>`)}</select></label>
          <label class="field"><span>Duración (mm:ss)</span><input class="input" name="durationSec" placeholder="4:30" value="${song.durationSec != null ? fmtDuration(song.durationSec) : ''}"></label>
        </div>
        <div class="grid-2">
          <label class="field"><span>Categoría</span><select class="input" name="category"><option value="">—</option>${(ctx.church.categories || []).map((c) => html`<option ${song.category === c ? 'selected' : ''}>${c}</option>`)}</select></label>
          <label class="field"><span>Etiquetas (separadas por comas)</span><input class="input" name="tags" value="${(song.tags || []).join(', ')}" placeholder="rápida, apertura, español"></label>
        </div>
        <label class="field"><span>Licencia CCLI (opcional)</span><input class="input" name="ccli" value="${v('ccli')}" style="max-width:240px"></label>
      </section>
      <section class="card card-pad stack">
        <h2>Letra</h2>
        <p class="faint small" style="margin:0">Texto de la letra. El editor con acordes sobre la letra y transposición llega en la fase 4.</p>
        <textarea class="input" name="lyrics" rows="12" placeholder="Verso 1&#10;…">${v('lyrics')}</textarea>
      </section>
      <section class="card card-pad stack">
        <h2>Notas</h2>
        <label class="field"><span>Notas del director</span><textarea class="input" name="directorNotes" rows="3">${v('directorNotes')}</textarea></label>
        <label class="field"><span>Descripción</span><textarea class="input" name="description" rows="3">${v('description')}</textarea></label>
      </section>
      <div class="err"></div>
      <div class="row"><button class="btn primary">${id ? 'Guardar cambios' : 'Crear canción'}</button><a class="btn ghost" href="${id ? `#/cancion/${id}` : '#/biblioteca'}">Cancelar</a></div>
    </form>`
  );
  const f = $('#f', el);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('.err', f).textContent = '';
    try {
      const d = formData(f);
      const saved = id ? await lib.updateSong(ctx, id, d, song.version) : await lib.createSong(ctx, d);
      toast(id ? 'Cambios guardados' : 'Canción creada');
      go(`/cancion/${saved.id}`);
    } catch (err) {
      $('.err', f).textContent = err.message;
      if (err.name === 'ConflictError') song.version = err.current.version;
    }
  });
}
