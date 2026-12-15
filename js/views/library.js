// Biblioteca: buscador con filtros por nombre, autor, tonalidad, BPM, categoría y etiquetas.
import * as lib from '../library/songs.js';
import { can, LEVEL } from '../core/permissions.js';
import { html, ic, mount, $, $$, fmtDuration } from '../ui/dom.js';
import { go } from '../main.js';

const blank = () => ({ owner: '', q: '', key: '', category: '', bpmMin: '', bpmMax: '', tags: [], sort: 'title' });
let state = blank();

export async function libraryView(el, _p, { ctx }) {
  // Los filtros se recuerdan mientras navegas, pero no pasan a otra cuenta o iglesia.
  const owner = `${ctx.user.id}:${ctx.church.id}`;
  if (state.owner !== owner) state = { ...blank(), owner };
  const canEdit = can(ctx.membership, ctx.church, 'library', LEVEL.edit);
  const tags = await lib.allTags(ctx);
  state.tags = state.tags.filter((t) => tags.includes(t));
  const total = (await lib.listSongs(ctx)).length;

  mount(
    el,
    html`
    <div class="page-head">
      <div><h1>Biblioteca</h1><p>${total} ${total === 1 ? 'canción' : 'canciones'} en ${ctx.church.name}</p></div>
      ${canEdit ? html`<div class="row"><a class="btn" href="#/importar">${ic('scan-text', 16)}Importar</a><a class="btn primary" href="#/cancion/nueva">${ic('plus', 16)}Nueva canción</a></div>` : ''}
    </div>
    <div class="lib-tools">
      <label class="search">${ic('search', 16)}<input class="input" id="q" type="search" placeholder="Buscar por nombre, autor, artista o etiqueta" value="${state.q}"></label>
      <select class="input" id="key" style="width:auto"><option value="">Tonalidad</option>
        ${lib.ALL_KEYS.map((k) => html`<option ${state.key === k ? 'selected' : ''}>${k}</option>`)}</select>
      <select class="input" id="category" style="width:auto"><option value="">Categoría</option>
        ${(ctx.church.categories || []).map((c) => html`<option ${state.category === c ? 'selected' : ''}>${c}</option>`)}</select>
      <input class="input" id="bpmMin" type="number" inputmode="numeric" placeholder="BPM mín" style="width:112px" value="${state.bpmMin}">
      <input class="input" id="bpmMax" type="number" inputmode="numeric" placeholder="BPM máx" style="width:112px" value="${state.bpmMax}">
      <select class="input" id="sort" style="width:auto">
        <option value="title" ${state.sort === 'title' ? 'selected' : ''}>A–Z</option>
        <option value="recent" ${state.sort === 'recent' ? 'selected' : ''}>Recientes</option>
        <option value="bpm" ${state.sort === 'bpm' ? 'selected' : ''}>Por BPM</option>
      </select>
    </div>
    ${tags.length ? html`<div class="filters">${tags.slice(0, 24).map((t) => html`<button class="chip ${state.tags.includes(t) ? 'on' : ''}" data-tag="${t}">${t}</button>`)}</div>` : ''}
    <section class="card" id="results"></section>`
  );

  const refresh = async () => {
    const songs = await lib.listSongs(ctx, state);
    const box = $('#results', el);
    if (!songs.length) {
      mount(
        box,
        html`<div class="empty">${ic('library-big', 28)}${
          total ? 'Ninguna canción coincide con los filtros.' : canEdit ? 'La biblioteca está vacía. Crea la primera canción.' : 'La biblioteca está vacía.'
        }</div>`
      );
      return;
    }
    mount(
      box,
      html`<table class="song-table">
        <thead><tr><th style="width:64px">Tono</th><th>Canción</th><th>BPM</th><th class="hide-sm">Compás</th><th class="hide-sm">Categoría</th><th class="hide-sm">Arreglos</th><th class="hide-sm">Duración</th></tr></thead>
        <tbody>${songs.map(
          (s) => html`<tr data-id="${s.id}">
            <td><span class="key-badge">${s.originalKey || '—'}</span></td>
            <td><div class="song-title">${s.title}</div><div class="faint small">${[s.author, s.artist].filter(Boolean).join(' · ') || 'Sin autor'}</div></td>
            <td class="num">${s.bpm ?? '—'}</td>
            <td class="num hide-sm">${s.timeSig || '—'}</td>
            <td class="hide-sm muted small">${s.category || '—'}</td>
            <td class="num hide-sm">${s.arrangementCount}</td>
            <td class="num hide-sm">${fmtDuration(s.durationSec)}</td></tr>`
        )}</tbody></table>`
    );
    $$('tr[data-id]', box).forEach((tr) => (tr.onclick = () => go(`/cancion/${tr.dataset.id}`)));
  };

  let t;
  $('#q', el).addEventListener('input', (e) => {
    state.q = e.target.value;
    clearTimeout(t);
    t = setTimeout(refresh, 120);
  });
  for (const id of ['key', 'category', 'bpmMin', 'bpmMax', 'sort']) {
    $('#' + id, el).addEventListener('change', (e) => {
      state[id] = e.target.value;
      refresh();
    });
  }
  $$('[data-tag]', el).forEach(
    (b) =>
      (b.onclick = () => {
        const tg = b.dataset.tag;
        state.tags = state.tags.includes(tg) ? state.tags.filter((x) => x !== tg) : [...state.tags, tg];
        b.classList.toggle('on');
        refresh();
      })
  );
  await refresh();
}
