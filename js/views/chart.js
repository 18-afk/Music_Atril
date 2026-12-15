// Cifrados: panel en la ficha de canción, editor y vista a pantalla completa.
import * as charts from '../chords/charts.js';
import * as cp from '../chords/chordpro.js';
import * as T from '../chords/theory.js';
import { chartHTML, styleVars, fitLines } from '../chords/render.js';
import { guitarShapes, guitarSVG, pianoSVG, notesLabel } from '../chords/diagrams.js';
import * as lib from '../library/songs.js';
import { can, LEVEL } from '../core/permissions.js';
import { html, ic, raw, mount, $, $$, modal, confirmDialog, toast, showError, esc } from '../ui/dom.js';
import { go, app } from '../main.js';
import { kv } from '../core/kv.js';

export const INSTRUMENT_SUGGESTIONS = ['Guitarra', 'Guitarra eléctrica', 'Piano', 'Teclados', 'Bajo', 'Voces', 'Coros', 'Batería'];

// ---------- Preferencias de vista (por dispositivo) ----------

function viewPrefs() {
  let p = {};
  try {
    p = JSON.parse(kv.get('ma.chart.view') || '{}');
  } catch {}
  const u = app.user?.prefs || {};
  return {
    notation: p.notation || u.notation || 'american',
    spelling: p.spelling || (u.accidentals === 'sharps' || u.accidentals === 'flats' ? u.accidentals : 'auto'),
    showChords: p.showChords ?? true,
    diagrams: p.diagrams || 'off',
    sizeDelta: p.sizeDelta || 0,
  };
}
function saveViewPrefs(p) {
  try {
    kv.set('ma.chart.view', JSON.stringify(p));
  } catch {}
}

const sessionKeys = new Map(); // chartId -> { key, capo }

function displayState(chart, arrangement) {
  if (!sessionKeys.has(chart.id)) sessionKeys.set(chart.id, { key: arrangement?.key || chart.key || '', capo: 0 });
  return sessionKeys.get(chart.id);
}

/** Opciones de formato para un cifrado según la vista. */
// docCapo: capo que indica el propio cifrado ({capo: 4} o «Capo 4»). Con st.sound se ven
// los acordes como suenan (formas + capo); sin él, como se tocan (tal cual está escrito).
function formatOpts(chart, st, vp, docCapo = 0) {
  const extra = st.sound && docCapo ? docCapo : 0;
  const semis = T.semitonesBetween(chart.key, st.key) - st.capo + extra;
  let shapeKey = st.capo ? T.transposeKey(st.key, -st.capo, 'auto') : st.key;
  if (extra && shapeKey) shapeKey = T.transposeKey(shapeKey, extra, 'auto');
  return { semis, key: shapeKey || chart.key, spelling: vp.spelling, notation: vp.notation, showChords: vp.showChords };
}

function capoToggle(docCapo, st, key) {
  if (!docCapo) return '';
  const sounding = key ? T.transposeKey(key, docCapo, 'auto') : '';
  return html`<span class="seg-toggle" role="group" aria-label="Capo ${docCapo}">
    <button class="${st.sound ? '' : 'on'}" data-sound="0" title="Las formas que se tocan con capo ${docCapo}">Capo ${docCapo}: como se toca</button>
    <button class="${st.sound ? 'on' : ''}" data-sound="1" title="Los acordes reales que suenan">Como suena${sounding ? ` (${sounding})` : ''}</button></span>`;
}

function keyOptions(chart, current) {
  const minor = /m$/.test(chart.key || '');
  return T.KEY_CHOICES.map((k) => k + (minor ? 'm' : '')).map((k) => html`<option ${k === current ? 'selected' : ''}>${k}</option>`);
}

// ---------- Diagramas ----------

async function diagramsHTML(model, opts, kind) {
  if (kind === 'off' || !opts.showChords) return '';
  const seen = [];
  for (const c of model.chords) {
    const label = T.formatChord(c, { ...opts, notation: opts.notation === 'numbers' ? 'american' : opts.notation });
    if (!seen.some((s) => s.label === label)) seen.push({ raw: c, label });
  }
  if (!seen.length) return '';
  let out = '<div class="diagrams">';
  for (const { raw: c, label } of seen) {
    if (kind === 'piano') {
      out += `<figure>${pianoSVG(c, opts.semis, { label })}<figcaption>${esc(notesLabel(c, opts.semis, T.spellingFor(opts.key, opts.spelling)))}</figcaption></figure>`;
    } else {
      const g = await guitarShapes(c, opts.semis).catch(() => null);
      out += g ? `<figure>${guitarSVG(g.positions[0], esc(label), { approx: g.approx })}</figure>` : `<figure class="nod"><div class="dl">${esc(label)}</div><small>sin diagrama</small></figure>`;
    }
  }
  out += '</div>';
  if (kind === 'guitar') out += '<p class="faint small diag-note">* Posición aproximada (sin la extensión o el bajo exacto). Diagramas de chords-db.</p>';
  return out;
}

// =====================================================================
// Panel en la ficha de la canción
// =====================================================================

export async function chartPanel(el, ctx, song, arrangements, state = {}) {
  const canEdit = can(ctx.membership, ctx.church, 'library', LEVEL.edit);
  const all = await charts.listForSong(ctx, song.id);
  const arrId = state.arrId && arrangements.some((a) => a.id === state.arrId) ? state.arrId : (arrangements.find((a) => all.some((c) => c.arrangementId === a.id)) || arrangements[0]).id;
  const arr = arrangements.find((a) => a.id === arrId);
  const list = all.filter((c) => c.arrangementId === arrId);
  const chart = list.find((c) => c.id === state.chartId) || list[0];
  const vp = viewPrefs();
  const rerender = (patch = {}) => chartPanel(el, ctx, song, arrangements, { arrId, chartId: chart?.id, ...patch });

  const head = html`<div class="chart-pick">
    <div class="row wrap" style="gap:6px">${arrangements.map(
      (a) => html`<button class="chip ${a.id === arrId ? 'on' : ''}" data-arr="${a.id}">${a.name}${a.key ? ` · ${a.key}` : ''}</button>`
    )}</div>
    <div class="row wrap" style="gap:6px">${list.map(
      (c) => html`<button class="chip ${c.id === chart?.id ? 'on' : ''}" data-chart="${c.id}">${ic('music-4', 13)}${c.instrument || 'General'}</button>`
    )}${canEdit ? html`<button class="chip" id="new-chart">${ic('plus', 13)}${list.length ? 'Otro instrumento' : 'Crear cifrado'}</button>` : ''}</div>
  </div>`;

  if (!chart) {
    mount(
      el,
      html`${head}<section class="card"><div class="empty">${ic('music-4', 28)}${
        canEdit ? 'Este arreglo aún no tiene cifrado. Créalo a partir de la letra o pega uno con acordes.' : 'Este arreglo aún no tiene cifrado.'
      }</div></section>`
    );
    bindPick();
    return;
  }

  const st = displayState(chart, arr);
  const model = cp.parse(chart.source);
  const docCapo = model.meta.capo || 0;
  const opts = formatOpts(chart, st, vp, docCapo);
  const style = { ...chart.style, size: chart.style.size + vp.sizeDelta };
  const semis = T.semitonesBetween(chart.key, st.key);

  mount(
    el,
    html`${head}
    <div class="chart-bar">
      ${chart.key
        ? html`<label class="cb-item" title="Tonalidad"><span>Tono</span><select class="input" id="ck">${keyOptions(chart, st.key)}</select></label>
      <button class="btn icon sm" id="kdown" aria-label="Bajar medio tono">−</button><button class="btn icon sm" id="kup" aria-label="Subir medio tono">+</button>`
        : html`<span class="cb-item faint small" title="Para transponer, indica en el editor en qué tono está escrito">Tono sin indicar</span>`}
      <label class="cb-item"><span>Capo</span><select class="input" id="capo">${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => html`<option value="${n}" ${st.capo === n ? 'selected' : ''}>${n || '—'}</option>`)}</select></label>
      <label class="cb-item"><span>Cifrado</span><select class="input" id="nota">
        <option value="american" ${vp.notation === 'american' ? 'selected' : ''}>Americano</option>
        <option value="latin" ${vp.notation === 'latin' ? 'selected' : ''}>Latino</option>
        <option value="numbers" ${vp.notation === 'numbers' ? 'selected' : ''}>Números</option></select></label>
      <label class="cb-item"><span>♯/♭</span><select class="input" id="spell">
        <option value="auto" ${vp.spelling === 'auto' ? 'selected' : ''}>Auto</option>
        <option value="sharps" ${vp.spelling === 'sharps' ? 'selected' : ''}>♯</option>
        <option value="flats" ${vp.spelling === 'flats' ? 'selected' : ''}>♭</option></select></label>
      <label class="cb-item"><span>Diagramas</span><select class="input" id="diag">
        <option value="off" ${vp.diagrams === 'off' ? 'selected' : ''}>No</option>
        <option value="guitar" ${vp.diagrams === 'guitar' ? 'selected' : ''}>Guitarra</option>
        <option value="piano" ${vp.diagrams === 'piano' ? 'selected' : ''}>Piano</option></select></label>
      <label class="check small"><input type="checkbox" id="showch" ${vp.showChords ? 'checked' : ''}>Acordes</label>
      <span class="grow"></span>
      <button class="btn icon sm ghost" id="aminus" aria-label="Letra más pequeña">A−</button><button class="btn icon sm ghost" id="aplus" aria-label="Letra más grande">A+</button>
      <a class="btn sm" href="#/cifrado/${chart.id}">${ic('maximize', 15)}Atril</a>
      <button class="btn sm" id="export">${ic('download', 15)}Exportar</button>
      ${canEdit ? html`<a class="btn sm primary" href="#/cancion/${song.id}/cifrado/${chart.id}">${ic('pencil', 15)}Editar</a>` : ''}
    </div>
    <section class="card chart-card">
      <div class="chart-meta">
        <span class="key-badge">${st.key || '—'}</span>
        ${capoToggle(docCapo, st, st.key)}
        ${semis ? html`<span class="faint small">escrito en ${chart.key}, transpuesto ${semis > 0 ? '+' : ''}${semis}</span>` : ''}
        ${st.capo ? html`<span class="tag">Capo ${st.capo} · formas de ${T.transposeKey(st.key, -st.capo)}</span>` : ''}
        ${arr.bpm ? html`<span class="num">${arr.bpm} BPM</span>` : ''}${arr.timeSig || song.timeSig ? html`<span class="num">${arr.timeSig || song.timeSig}</span>` : ''}
      </div>
      <div id="diags"></div>
      <div class="chart ${vp.showChords ? '' : 'no-chords'}" style="${styleVars(style)}">${raw(chartHTML(model, opts))}</div>
    </section>`
  );
  diagramsHTML(model, opts, vp.diagrams).then((h) => ($('#diags', el).innerHTML = h));
  fitLines($('.chart-card .chart', el));
  $$('[data-sound]', el).forEach((b) => (b.onclick = () => ((st.sound = b.dataset.sound === '1'), rerender())));
  bindPick();

  const setKey = (k) => {
    st.key = k;
    rerender();
  };
  if (chart.key) {
    $('#ck', el).onchange = (e) => setKey(e.target.value);
    $('#kup', el).onclick = () => setKey(T.transposeKey(st.key || chart.key, 1, vp.spelling === 'auto' ? 'auto' : vp.spelling));
    $('#kdown', el).onclick = () => setKey(T.transposeKey(st.key || chart.key, -1, vp.spelling === 'auto' ? 'auto' : vp.spelling));
  }
  $('#capo', el).onchange = (e) => ((st.capo = Number(e.target.value)), rerender());
  const pref = (k, v) => {
    saveViewPrefs({ ...viewPrefs(), [k]: v });
    rerender();
  };
  $('#nota', el).onchange = (e) => pref('notation', e.target.value);
  $('#spell', el).onchange = (e) => pref('spelling', e.target.value);
  $('#diag', el).onchange = (e) => pref('diagrams', e.target.value);
  $('#showch', el).onchange = (e) => pref('showChords', e.target.checked);
  $('#aplus', el).onclick = () => pref('sizeDelta', Math.min(16, vp.sizeDelta + 2));
  $('#aminus', el).onclick = () => pref('sizeDelta', Math.max(-8, vp.sizeDelta - 2));
  $('#export', el).onclick = (e) => exportMenu(e.currentTarget, { song, arr, chart, model, opts, st, style });

  function bindPick() {
    $$('[data-arr]', el).forEach((b) => (b.onclick = () => chartPanel(el, ctx, song, arrangements, { arrId: b.dataset.arr })));
    $$('[data-chart]', el).forEach((b) => (b.onclick = () => rerender({ chartId: b.dataset.chart })));
    const nb = $('#new-chart', el);
    if (nb) nb.onclick = () => newChartDialog(ctx, song, arrangements.find((a) => a.id === arrId), list, all);
  }
}

async function newChartDialog(ctx, song, arr, list, all) {
  const others = all.filter((c) => c.arrangementId !== arr.id || true);
  const created = await modal({
    title: `Nuevo cifrado · ${arr.name}`,
    submit: 'Crear',
    body: html`<div class="stack">
      <label class="field"><span>Instrumento</span><input class="input" name="instrument" list="inst-list" placeholder="Déjalo vacío para el cifrado general" value="${list.length ? '' : ''}">
        <datalist id="inst-list">${INSTRUMENT_SUGGESTIONS.map((i) => html`<option>${i}</option>`)}</datalist></label>
      <label class="field"><span>Empezar desde</span><select class="input" name="from">
        ${song.lyrics ? html`<option value="lyrics">La letra de la canción (sin acordes)</option>` : ''}
        ${others.map((c) => html`<option value="${c.id}">Copiar: ${c.instrument || 'General'} (${c.key})</option>`)}
        <option value="blank">En blanco</option>
      </select></label>
      <p class="faint small" style="margin:0">Cada instrumento puede tener su propio cifrado dentro del mismo arreglo, sin duplicar la canción.</p>
    </div>`,
    onSubmit: async (f) => {
      const from = f.elements.from.value;
      let source = '[Verso 1]\n\n';
      let key = arr.key || song.originalKey;
      if (from === 'lyrics') source = cp.fromLyrics(song.lyrics);
      else if (from !== 'blank') {
        const src = all.find((c) => c.id === from);
        source = src.source;
        key = src.key;
      }
      return charts.createChart(ctx, { songId: song.id, arrangementId: arr.id, instrument: f.elements.instrument.value, source, key, style: all[0]?.style });
    },
  });
  if (created) go(`/cancion/${song.id}/cifrado/${created.id}`);
}

// ---------- Exportar ----------

function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  a.download = name;
  document.body.append(a); // Safari/Chromium solo respetan el nombre si el enlace está en el documento
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}

function safeName(s) {
  // Sin acentos: algunos navegadores ignoran el nombre de descarga si tiene caracteres no ASCII.
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/[\\/:*?"<>|]+/g, '').trim() || 'cifrado';
}

function exportMenu(anchor, { song, arr, chart, model, opts, st, style }) {
  $$('.popover').forEach((p) => p.remove());
  const p = document.createElement('div');
  p.className = 'popover';
  p.innerHTML = html`<button data-x="print">${ic('file-text', 16)}Imprimir o guardar PDF</button>
    <button data-x="cho">${ic('music-4', 16)}ChordPro (.cho), en ${st.key}</button>
    <button data-x="txt">${ic('file-text', 16)}Texto con acordes arriba (.txt)</button>
    <button data-x="lyr">${ic('type', 16)}Solo letra (.txt)</button>`.__raw;
  document.body.append(p);
  const r = anchor.getBoundingClientRect();
  p.style.top = `${r.bottom + 6 + scrollY}px`;
  p.style.left = `${Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8))}px`;
  setTimeout(() => document.addEventListener('pointerdown', (e) => !p.contains(e.target) && p.remove(), { once: true, capture: true }));
  const base = safeName(`${song.title}${chart.instrument ? ` - ${chart.instrument}` : ''} (${st.key})`);
  const american = { ...opts, notation: opts.notation === 'numbers' ? 'american' : opts.notation };
  const fmt = (c) => T.transposeChordText(c, opts.semis, opts);
  $$('[data-x]', p).forEach(
    (b) =>
      (b.onclick = () => {
        p.remove();
        const x = b.dataset.x;
        if (x === 'print') printChart({ song, arr, chart, model, opts, st, style });
        else if (x === 'cho') {
          let src = cp.transposeSource(chart.source, opts.semis + st.capo, { key: st.key, spelling: opts.spelling });
          src = src.replace(/^\{\s*(title|t|key|tempo|time)\s*:.*\}\n?/gim, '');
          const header = `{title: ${song.title}}\n${song.author ? `{subtitle: ${song.author}}\n` : ''}${st.key ? `{key: ${st.key}}\n` : ''}${arr.bpm ? `{tempo: ${arr.bpm}}\n` : ''}${arr.timeSig || song.timeSig ? `{time: ${arr.timeSig || song.timeSig}}\n` : ''}${st.capo ? `{capo: ${st.capo}}\n` : ''}\n`;
          download(`${base}.cho`, header + src);
        } else if (x === 'txt') {
          download(`${base}.txt`, `${song.title}\nTono: ${st.key}${st.capo ? ` (capo ${st.capo})` : ''}${arr.bpm ? ` · ${arr.bpm} BPM` : ''}\n\n` + cp.toChordsOverLyrics(model, fmt));
        } else if (x === 'lyr') download(safeName(`${song.title} - letra`) + '.txt', `${song.title}\n\n` + cp.toLyrics(model));
        void american;
      })
  );
}

function printChart({ song, arr, chart, model, opts, st, style }) {
  document.getElementById('print-area')?.remove();
  const box = document.createElement('div');
  box.id = 'print-area';
  box.innerHTML = html`<header class="pr-head"><h1>${song.title}</h1>
      <div>${[song.author, st.key ? `Tono ${st.key}` : '', st.capo ? `Capo ${st.capo}` : '', arr.bpm ? `${arr.bpm} BPM` : '', arr.timeSig, arr.name !== 'Original' ? arr.name : '', chart.instrument].filter(Boolean).join(' · ')}</div></header>
    <div class="chart" style="${styleVars({ ...style, chordColor: '#000000', sectionColor: '#000000' })}">${raw(chartHTML(model, opts))}</div>
    ${song.ccli ? html`<footer class="pr-foot">CCLI ${song.ccli}</footer>` : ''}`.__raw;
  document.body.append(box);
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    box.remove();
    removeEventListener('afterprint', done);
  };
  addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

// =====================================================================
// Editor
// =====================================================================

export function diatonic(key) {
  const c = T.parseChord(key);
  if (!c) return [];
  const minor = T.isMinorSuffix(c.suffix);
  const steps = minor ? [[0, 'm'], [2, 'dim'], [3, ''], [5, 'm'], [7, 'm'], [8, ''], [10, ''], [7, '']] : [[0, ''], [2, 'm'], [4, 'm'], [5, ''], [7, ''], [9, 'm'], [11, 'dim'], [10, '']];
  const sp = T.spellingFor(key, 'auto');
  return [...new Set(steps.map(([s, q]) => T.noteName((c.root + s) % 12, { spelling: sp }) + q))];
}

export async function chartEditorView(el, [songId, chartId], { ctx }) {
  if (!can(ctx.membership, ctx.church, 'library', LEVEL.edit)) {
    mount(el, html`<div class="empty">No tienes permiso para editar cifrados.</div>`);
    return;
  }
  let chart, data;
  try {
    chart = await charts.getChart(ctx, chartId);
    data = await lib.getSong(ctx, songId);
    if (chart.songId !== songId) throw new Error('El cifrado no pertenece a esta canción.');
  } catch (e) {
    mount(el, html`<div class="empty">${e.message}</div>`);
    return;
  }
  const { song } = data;
  let arr = data.arrangements.find((a) => a.id === chart.arrangementId);
  let source = chart.source;
  let key = chart.key;
  let style = { ...chart.style };
  let version = chart.version;
  let dirty = false;

  mount(
    el,
    html`
    <a class="small muted row" href="#/cancion/${song.id}" style="gap:4px;margin-bottom:12px">${ic('chevron-left', 16)}${song.title}</a>
    <div class="page-head" style="margin-bottom:14px">
      <div><h1>Editor de cifrado</h1><p>${arr.name}${chart.instrument ? ` · ${chart.instrument}` : ' · General'}</p></div>
      <div class="row"><span class="faint small" id="state"></span><button class="btn primary" id="save">${ic('check', 16)}Guardar</button></div>
    </div>
    <div class="ed">
      <div class="ed-left">
        <div class="card card-pad stack ed-props">
          <div class="grid-4">
            <label class="field"><span>Instrumento</span><input class="input" id="inst" list="inst-l" value="${chart.instrument}" placeholder="General">
              <datalist id="inst-l">${INSTRUMENT_SUGGESTIONS.map((i) => html`<option>${i}</option>`)}</datalist></label>
            <label class="field"><span>Tono del cifrado</span><select class="input" id="key"><option value="" ${key ? '' : 'selected'}>Sin indicar</option>${[...T.KEY_CHOICES, ...T.KEY_CHOICES.map((k) => k + 'm')].map((k) => html`<option ${k === key ? 'selected' : ''}>${k}</option>`)}</select></label>
            <label class="field"><span>BPM</span><input class="input" id="bpm" type="number" min="20" max="320" value="${arr.bpm ?? ''}"></label>
            <label class="field"><span>Compás</span><select class="input" id="ts"><option value="">Sin indicar</option>${lib.TIME_SIGS.map((t) => html`<option ${arr.timeSig === t ? 'selected' : ''}>${t}</option>`)}</select></label>
          </div>
          <div class="row wrap" style="gap:8px">
            <span class="small muted">Cambiar tonalidad del cifrado:</span>
            <button class="btn sm" id="tdown">−½ tono</button><button class="btn sm" id="tup">+½ tono</button>
            <select class="input" id="tto" style="width:auto;height:32px"><option value="">Llevar a…</option>${T.KEY_CHOICES.map((k) => html`<option>${k}${/m$/.test(key) ? 'm' : ''}</option>`)}</select>
          </div>
        </div>
        <div class="ed-tools">
          ${cp.SECTION_TYPES.map(([, label]) => html`<button class="chip" data-sec="${label}">+ ${label}</button>`)}
          <button class="chip" data-sec="?">+ Etiqueta…</button>
          <button class="chip" id="ins-cmt">+ Indicación</button>
          <button class="chip" id="ins-bars">+ Compases</button>
          <button class="chip" id="paste">${ic('upload', 12)}Pegar cifrado</button>
        </div>
        <div class="ed-palette" id="palette"></div>
        <textarea class="input ed-src" id="src" spellcheck="false" autocapitalize="off" autocomplete="off">${source}</textarea>
        <div class="err" id="warn"></div>
        <details class="card card-pad ed-style"><summary>Tipografía y colores</summary>
          <div class="grid-4" style="margin-top:12px">
            <label class="field"><span>Tipografía</span><select class="input" id="font">${Object.entries(charts.FONTS).map(([k, v]) => html`<option value="${k}" ${style.font === k ? 'selected' : ''}>${v}</option>`)}</select></label>
            <label class="field"><span>Tamaño</span><input class="input" id="size" type="number" min="11" max="40" value="${style.size}"></label>
            <label class="field"><span>Color de acordes</span><input class="input" id="cc" type="color" value="${style.chordColor}"></label>
            <label class="field"><span>Color de secciones</span><input class="input" id="sc" type="color" value="${style.sectionColor}"></label>
          </div>
          <label class="check" style="margin-top:12px"><input type="checkbox" id="cols" ${style.columns === 2 ? 'checked' : ''}>Dos columnas en pantallas anchas</label>
        </details>
        <details class="card card-pad ed-help"><summary>Cómo escribir</summary>
          <pre class="mono small">[Verso 1]
[D]Señor mi Dios, al con[A]templar los cielos
| D  A | Bm  G |  x2
{c: Subir intensidad}</pre>
          <p class="faint small">Los acordes van entre corchetes justo antes de la sílaba. Una línea con solo <code>[Nombre]</code> abre una sección. En la vista previa puedes tocar una letra para poner un acorde, o tocar un acorde para cambiarlo o quitarlo. Se aceptan acordes en latino (Re, Sol7, Fa#m). «Do» siempre se lee como Do (C).</p>
        </details>
        <button class="btn ghost danger sm" id="del" style="align-self:flex-start">${ic('trash-2', 14)}Eliminar este cifrado</button>
      </div>
      <div class="ed-right">
        <div class="card chart-card"><div class="chart editable" id="preview"></div></div>
      </div>
    </div>`
  );

  const ta = $('#src', el);
  const preview = $('#preview', el);
  const setState = (t) => ($('#state', el).textContent = t);

  const renderPreview = () => {
    const model = cp.parse(source);
    preview.setAttribute('style', styleVars(style));
    preview.innerHTML = chartHTML(model, { key, notation: 'american', spelling: 'auto', editable: true });
    fitLines(preview);
    const unknown = [];
    for (const s of model.sections) for (const l of s.lines) if (l.kind === 'lyrics') for (const g of l.segments) if (g.annotation) unknown.push(g.annotation);
    $('#warn', el).textContent = unknown.length ? `No reconozco como acorde: ${[...new Set(unknown)].map((u) => `[${u}]`).join(', ')} (se muestra como nota).` : '';
    const used = [...model.chords];
    const pal = [...new Set([...used, ...diatonic(key)])];
    mount(
      $('#palette', el),
      html`<span class="faint small">Insertar acorde:</span>${pal.map((c) => html`<button class="chip ${used.includes(c) ? 'on' : ''}" data-ch="${c}">${c}</button>`)}<button class="chip" data-ch="?">Otro…</button>`
    );
    $$('[data-ch]', el).forEach(
      (b) =>
        (b.onmousedown = (e) => {
          e.preventDefault(); // conserva el cursor en el texto
          if (b.dataset.ch === '?') askChord('').then((c) => c && insertAtCursor(`[${c}]`));
          else insertAtCursor(`[${b.dataset.ch}]`);
        })
    );
  };

  const change = (next, { keepCursor = true } = {}) => {
    const pos = ta.selectionStart;
    source = next;
    if (ta.value !== next) {
      ta.value = next;
      if (keepCursor) ta.setSelectionRange(pos, pos);
    }
    dirty = true;
    setState('Cambios sin guardar');
    renderPreview();
  };

  const insertAtCursor = (text) => {
    const s = ta.selectionStart ?? source.length;
    const e = ta.selectionEnd ?? s;
    const next = source.slice(0, s) + text + source.slice(e);
    ta.value = next;
    ta.focus();
    ta.setSelectionRange(s + text.length, s + text.length);
    change(next, { keepCursor: false });
  };

  const insertBlock = (text) => {
    const s = ta.selectionStart ?? source.length;
    const lineStart = source.lastIndexOf('\n', s - 1) + 1;
    const before = source.slice(0, lineStart);
    const block = (before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '') + text + '\n';
    const next = before + block + source.slice(lineStart);
    ta.value = next;
    ta.focus();
    const at = before.length + block.length;
    ta.setSelectionRange(at, at);
    change(next, { keepCursor: false });
  };

  ta.addEventListener('input', () => change(ta.value));
  ta.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    }
  });

  $$('[data-sec]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        let label = b.dataset.sec;
        if (label === '?') {
          label = await askText('Etiqueta de sección', 'Ejemplo: Vamp, Coro final, Espontáneo');
          if (!label) return;
        } else if (['Verso', 'Coro', 'Pre-coro', 'Puente'].includes(label)) {
          const n = cp.parse(source).sections.filter((s) => s.type === cp.sectionType(label)).length;
          if (label === 'Verso' || n) label = `${label} ${n + 1}`;
        }
        insertBlock(`[${label}]`);
      })
  );
  $('#ins-cmt', el).onclick = async () => {
    const t = await askText('Indicación musical', 'Ejemplo: Subir intensidad, Solo piano, Repetir 2 veces');
    if (t) insertBlock(`{c: ${t}}`);
  };
  $('#ins-bars', el).onclick = () => {
    const d = diatonic(key);
    insertBlock(`| ${d[0] || 'C'} | ${d[4] || 'G'} | ${d[5] || 'Am'} | ${d[3] || 'F'} |`);
  };
  $('#paste', el).onclick = async () => {
    const r = await modal({
      title: 'Pegar cifrado',
      submit: 'Insertar',
      wide: true,
      body: html`<p class="muted small" style="margin-top:0">Pega un cifrado con los acordes en la línea de arriba de la letra (como en muchas páginas). Se convierte al formato del editor. También acepta texto que ya tenga [acordes].</p>
        <textarea class="input mono" name="t" rows="14" placeholder="D              A&#10;Señor mi Dios, al contemplar los cielos"></textarea>
        <label class="check" style="margin-top:10px"><input type="checkbox" name="replace">Reemplazar todo el cifrado actual</label>`,
      onSubmit: (f) => ({ text: f.elements.t.value, replace: f.elements.replace.checked }),
    });
    if (!r || !r.text.trim()) return;
    const conv = /\[[^\]]+\][^\n]/.test(r.text) ? r.text.trim() + '\n' : cp.fromChordsOverLyrics(r.text);
    if (r.replace) change(conv, { keepCursor: false });
    else insertBlock(conv.trim());
  };

  // Vista previa: tocar letra → poner acorde; tocar acorde → cambiar/quitar.
  preview.addEventListener('click', async (e) => {
    const ch = e.target.closest('[data-cs]');
    if (ch) {
      const cs = Number(ch.dataset.cs);
      const ce = Number(ch.dataset.ce);
      const r = await askChord(ch.dataset.chord, true);
      if (r == null) return;
      if (ch.dataset.line) {
        // Acorde en línea de compases: se reemplaza el token tal cual.
        change(source.slice(0, cs) + (r || '') + source.slice(ce), { keepCursor: false });
      } else change(source.slice(0, cs) + (r ? `[${r}]` : '') + source.slice(ce), { keepCursor: false });
      return;
    }
    const w = e.target.closest('[data-off]');
    if (w) {
      const off = Number(w.dataset.off);
      const c = await askChord('');
      if (c) change(source.slice(0, off) + `[${c}]` + source.slice(off), { keepCursor: false });
    }
  });

  const transposeAll = (semis, toKey) => {
    if (!semis) return;
    const newKey = toKey || T.transposeKey(key, semis);
    change(cp.transposeSource(source, semis, { key: newKey }), { keepCursor: false });
    key = newKey;
    $('#key', el).value = key;
    renderPreview();
    toast(`Cifrado llevado a ${key}`);
  };
  $('#tup', el).onclick = () => transposeAll(1);
  $('#tdown', el).onclick = () => transposeAll(-1);
  $('#tto', el).onchange = (e) => {
    if (e.target.value) transposeAll(T.semitonesBetween(key, e.target.value), e.target.value);
    e.target.value = '';
  };
  $('#key', el).onchange = (e) => {
    key = e.target.value;
    dirty = true;
    setState('Cambios sin guardar');
    renderPreview();
  };
  for (const [id, prop, num] of [['font', 'font'], ['size', 'size', true], ['cc', 'chordColor'], ['sc', 'sectionColor']]) {
    $('#' + id, el).addEventListener('input', (e) => {
      style[prop] = num ? Number(e.target.value) : e.target.value;
      dirty = true;
      setState('Cambios sin guardar');
      renderPreview();
    });
  }
  $('#cols', el).onchange = (e) => {
    style.columns = e.target.checked ? 2 : 1;
    dirty = true;
    renderPreview();
  };
  for (const id of ['bpm', 'ts', 'inst']) $('#' + id, el).addEventListener('input', () => ((dirty = true), setState('Cambios sin guardar')));

  const save = async () => {
    const btn = $('#save', el);
    btn.disabled = true;
    try {
      const saved = await charts.updateChart(ctx, chart.id, { source, key, style, instrument: $('#inst', el).value }, version);
      version = saved.version;
      const bpm = $('#bpm', el).value;
      const ts = $('#ts', el).value;
      if (String(arr.bpm ?? '') !== bpm || arr.timeSig !== ts) arr = await lib.updateArrangement(ctx, arr.id, { bpm, timeSig: ts }, arr.version);
      dirty = false;
      setState('Guardado');
      toast('Cifrado guardado');
    } catch (e) {
      showError(e);
    } finally {
      btn.disabled = false;
    }
  };
  $('#save', el).onclick = save;
  $('#del', el).onclick = async () => {
    if (!(await confirmDialog('Eliminar cifrado', `Se eliminará el cifrado ${chart.instrument || 'general'} de «${arr.name}».`))) return;
    await charts.deleteChart(ctx, chart.id);
    dirty = false;
    go(`/cancion/${song.id}`);
  };

  const guard = (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  };
  addEventListener('beforeunload', guard);
  const leave = () => {
    if (!location.hash.includes(`/cifrado/${chart.id}`)) {
      if (dirty) save();
      removeEventListener('beforeunload', guard);
      removeEventListener('hashchange', leave);
    }
  };
  addEventListener('hashchange', leave);
  renderPreview();
}

export function askText(title, placeholder) {
  return modal({
    title,
    submit: 'Insertar',
    body: html`<input class="input" name="t" placeholder="${placeholder}">`,
    onSubmit: (f) => f.elements.t.value.trim() || null,
  });
}

function askChord(current, allowRemove = false) {
  return new Promise((resolve) => {
    let removed = false;
    modal({
      title: current ? 'Cambiar acorde' : 'Poner acorde',
      submit: 'Aceptar',
      body: html`<input class="input mono" name="c" value="${current}" placeholder="D, Bm7, G/B, Sol, Fa#m…" autocapitalize="off" autocomplete="off">
        <div class="faint small" id="chk" style="margin-top:8px">&nbsp;</div>
        ${allowRemove ? html`<button type="button" class="btn danger sm" id="rm" style="margin-top:10px">${ic('trash-2', 14)}Quitar acorde</button>` : ''}`,
      onOpen: (f) => {
        const inp = f.elements.c;
        const show = () => {
          const c = T.parseChord(inp.value);
          $('#chk', f).textContent = !inp.value.trim() ? ' ' : c ? `Notas: ${notesLabel(inp.value)}` : 'No es un acorde reconocido (se guardará como nota).';
        };
        inp.addEventListener('input', show);
        inp.select();
        show();
        const rm = $('#rm', f);
        if (rm)
          rm.onclick = () => {
            removed = true;
            f.requestSubmit();
          };
      },
      onSubmit: (f) => (removed ? '' : f.elements.c.value.trim()),
    }).then((v) => resolve(v === true ? '' : v));
  });
}

// =====================================================================
// Pantalla completa (atril de cifrado)
// =====================================================================

export async function chartStageView(root, [chartId], { ctx }) {
  let chart, data;
  try {
    chart = await charts.getChart(ctx, chartId);
    data = await lib.getSong(ctx, chart.songId);
  } catch (e) {
    mount(root, html`<div class="stand"><div class="stand-msg">${e.message}<a class="btn" href="#/atril">Volver</a></div></div>`);
    return;
  }
  const { song } = data;
  const arr = data.arrangements.find((a) => a.id === chart.arrangementId);
  const st = displayState(chart, arr);
  let size = Number(kv.get('ma.chart.stage') || 0) || chart.style.size + 6;

  const paint = () => {
    const vp = viewPrefs();
    const model = cp.parse(chart.source);
    const docCapo = model.meta.capo || 0;
    const opts = formatOpts(chart, st, vp, docCapo);
    mount(
      root,
      html`<div class="stand chart-stage" data-color="normal">
        <header class="stand-bar">
          <a class="btn icon ghost" href="#/cancion/${song.id}" aria-label="Salir">${ic('chevron-left', 20)}</a>
          <div class="stand-title"><b class="ellipsis">${song.title}</b><span class="faint small ellipsis">${[arr.name, chart.instrument || 'General', arr.bpm ? `${arr.bpm} BPM` : '', arr.timeSig].filter(Boolean).join(' · ')}</span></div>
          <div class="stand-tools">
            ${docCapo ? html`<button class="btn sm ${st.sound ? 'primary' : ''}" id="ssound" title="Capo ${docCapo}: alternar entre como se toca y como suena">${st.sound ? 'Suena' : `Capo ${docCapo}`}</button>` : ''}
            ${chart.key ? html`<select class="input" id="sk" style="width:auto;height:34px">${keyOptions(chart, st.key)}</select>` : ''}
            <select class="input hide-xs" id="sn" style="width:auto;height:34px">
              <option value="american" ${vp.notation === 'american' ? 'selected' : ''}>Americano</option>
              <option value="latin" ${vp.notation === 'latin' ? 'selected' : ''}>Latino</option>
              <option value="numbers" ${vp.notation === 'numbers' ? 'selected' : ''}>Números</option></select>
            <button class="btn icon ghost" id="smaller" aria-label="Letra más pequeña">A−</button>
            <button class="btn icon ghost" id="bigger" aria-label="Letra más grande">A+</button>
          </div>
        </header>
        <div class="stand-stage chart-scroll" id="scroll" tabindex="-1">
          <div class="chart stage-chart ${vp.showChords ? '' : 'no-chords'}" style="${styleVars({ ...chart.style, size, chordColor: chart.style.chordColor })}">${raw(chartHTML(model, opts))}</div>
        </div>
      </div>`
    );
    const sc = $('#scroll', root);
    if ($('#sk', root)) $('#sk', root).onchange = (e) => ((st.key = e.target.value), paint());
    if ($('#ssound', root)) $('#ssound', root).onclick = () => ((st.sound = !st.sound), paint());
    fitLines($('.stage-chart', root));
    $('#sn', root).onchange = (e) => (saveViewPrefs({ ...viewPrefs(), notation: e.target.value }), paint());
    $('#bigger', root).onclick = () => ((size = Math.min(56, size + 2)), kv.set('ma.chart.stage', size), paint());
    $('#smaller', root).onclick = () => ((size = Math.max(12, size - 2)), kv.set('ma.chart.stage', size), paint());
    sc.focus({ preventScroll: true });
  };
  paint();
  const onKey = (e) => {
    if (!location.hash.startsWith('#/cifrado/')) return document.removeEventListener('keydown', onKey);
    if (e.target.closest?.('input, select, textarea')) return;
    const sc = $('#scroll', root);
    if (!sc) return;
    const page = sc.clientHeight * 0.85;
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) {
      e.preventDefault();
      sc.scrollBy({ top: page, behavior: 'smooth' });
    } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) {
      e.preventDefault();
      sc.scrollBy({ top: -page, behavior: 'smooth' });
    }
  };
  document.addEventListener('keydown', onKey);
}
