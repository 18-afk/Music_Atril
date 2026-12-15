// Ensayo: reproductor con la onda y las secciones, loop A‑B, repetir sección,
// velocidad sin cambiar el tono, metrónomo con cuenta inicial y mezcladora.
import * as reh from '../rehearsal/setups.js';
import * as lib from '../library/songs.js';
import { RehearsalPlayer } from '../rehearsal/player.js';
import { can, LEVEL } from '../core/permissions.js';
import { html, ic, mount, $, $$, modal, toast, showError } from '../ui/dom.js';
import { go } from '../main.js';

let current = null; // { player, cleanup }

function stopCurrent() {
  if (!current) return;
  current.cleanup();
  current = null;
}

export function fmtTime(sec, tenths = false) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return tenths ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}

/** «1:23.4», «83.4» o «1:23» → segundos. */
export function parseTime(v) {
  const s = String(v || '').trim().replace(',', '.');
  const m = s.match(/^(?:(\d{1,3}):)?(\d{1,4}(?:\.\d+)?)$/);
  if (!m) return null;
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
}

const trackName = (n) => n.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ');

export async function rehearsalView(el, [songId, arrId], { ctx }) {
  stopCurrent();
  let data;
  try {
    data = await reh.getSetup(ctx, songId, arrId);
  } catch (e) {
    mount(el, html`<div class="empty">${e.message} <a href="#/biblioteca" style="color:var(--gold)">Volver a la biblioteca</a></div>`);
    return;
  }
  const { song, arrangement: arr, arrangements, files } = data;
  let setup = data.setup;
  const canEdit = can(ctx.membership, ctx.church, 'rehearsal', LEVEL.edit);
  const canUpload = can(ctx.membership, ctx.church, 'library', LEVEL.edit);
  const timeSig = arr.timeSig || song.timeSig || '';
  const beats = reh.beatsPerBar(timeSig);
  const tracks = files.map((f) => ({ id: f.id, name: trackName(f.name) }));

  // Mezcla y velocidad: solo en este dispositivo.
  const mix = reh.loadMix(arr.id);
  mix.tracks ||= {};
  mix.click ||= { on: false, vol: 0.8 };
  mix.rate ||= 1;
  // Metrónomo: lo guardado para el equipo (o local si no hay permiso de editar).
  const click = { ...setup.click };

  const st = { loop: { a: null, b: null, on: false }, secLoop: false, editSecs: false, taps: [], loaded: false, dur: 0 };

  mount(
    el,
    html`
    <a class="small muted row" href="#/cancion/${song.id}" style="gap:4px;margin-bottom:12px">${ic('chevron-left', 16)}${song.title}</a>
    <div class="page-head"><div class="grow"><h1>Ensayo</h1>
      <p>${song.title}${arrangements.length > 1 ? '' : ` · ${arr.name}`} · ${[arr.key || song.originalKey ? `Tono ${arr.key || song.originalKey}` : 'Tono sin indicar', timeSig ? `Compás ${timeSig}` : 'Compás sin indicar'].join(' · ')}</p></div>
      ${arrangements.length > 1
        ? html`<label class="field" style="min-width:180px"><span>Arreglo</span><select class="input" id="arr">${arrangements.map((a) => html`<option value="${a.id}" ${a.id === arr.id ? 'selected' : ''}>${a.name}</option>`)}</select></label>`
        : ''}
    </div>

    <section class="card reh">
      <div class="reh-wave" id="wave-box">
        <canvas id="wave" aria-label="Onda de la canción: toca para ir a ese punto"></canvas>
        <div class="reh-msg" id="wave-msg"></div>
      </div>
      <div class="reh-time mono"><span id="cur">0:00</span><span class="faint" id="sec-now"></span><span class="faint" id="dur">${tracks.length ? '' : 'Solo metrónomo'}</span></div>
      <div class="reh-secs" id="secs"></div>
      <div class="reh-transport">
        <button class="btn icon ghost" id="prev" aria-label="Sección anterior">${ic('skip-back', 20)}</button>
        <button class="btn ghost" id="back5" aria-label="Regresar 5 segundos">${ic('rotate-ccw', 18)}5</button>
        <button class="btn primary reh-play" id="play" aria-label="Reproducir">${ic('play', 26)}</button>
        <button class="btn ghost" id="fwd5" aria-label="Adelantar 5 segundos">5${ic('rotate-cw', 18)}</button>
        <button class="btn icon ghost" id="next" aria-label="Sección siguiente">${ic('skip-forward', 20)}</button>
      </div>
      <div class="reh-row">
        <button class="btn sm" id="seta">A</button>
        <button class="btn sm" id="setb">B</button>
        <button class="chip" id="loopab">${ic('repeat', 14)} Repetir A‑B</button>
        <button class="chip" id="loopsec">${ic('repeat-1', 14)} Repetir sección</button>
        <span class="faint small" id="loop-info"></span>
      </div>
      <div class="reh-speed">
        <span class="small muted">Velocidad</span>
        <input type="range" id="rate" min="50" max="120" step="5" value="${Math.round(mix.rate * 100)}" aria-label="Velocidad">
        <b class="mono" id="rate-v">${Math.round(mix.rate * 100)} %</b>
        <button class="btn sm ghost" id="rate-reset" title="Velocidad normal">Normal</button>
      </div>
    </section>

    <div class="grid-2 reh-cards" style="align-items:start">
      <section class="card card-pad stack">
        <div class="row"><h2 class="grow reh-h">${ic('timer', 18)}Metrónomo</h2>
          <label class="check"><input type="checkbox" id="click-on" ${mix.click.on ? 'checked' : ''}> Clic</label></div>
        <div class="row wrap" style="gap:10px;align-items:flex-end">
          <label class="field" style="width:110px"><span>BPM</span><input class="input mono" id="bpm" type="number" inputmode="decimal" min="20" max="320" step="0.5" value="${click.bpm ?? ''}" placeholder="—"></label>
          <button class="btn" id="tap">${ic('hand', 16)}Tocar el tempo</button>
          <span class="faint small" id="tap-info"></span>
        </div>
        <p class="faint small" id="bpm-note" style="margin:0"></p>
        <div class="row wrap" style="gap:10px;align-items:flex-end">
          <label class="field" style="width:120px"><span>Primer tiempo</span><input class="input mono" id="offset" value="${fmtTime(click.offset, true)}"></label>
          <button class="btn sm" id="off-here">${ic('flag', 14)}Aquí</button>
          <button class="btn sm ghost mono" id="off-minus" aria-label="Un poco antes" title="0.02 s antes">−</button><button class="btn sm ghost mono" id="off-plus" aria-label="Un poco después" title="0.02 s después">+</button>
        </div>
        <div class="row wrap" style="gap:10px;align-items:flex-end">
          <label class="field" style="width:170px"><span>Cuenta inicial</span><select class="input" id="count">
            <option value="0">Sin cuenta</option><option value="1">1 compás (${beats})</option><option value="2">2 compases (${beats * 2})</option></select></label>
          <span class="faint small">${timeSig ? `Compás ${timeSig}: ${beats} tiempos, acento en el primero.` : 'Compás sin indicar: se cuenta en 4.'}</span>
        </div>
        ${canEdit ? '' : html`<p class="faint small" style="margin:0">Tus cambios al metrónomo solo valen en este dispositivo; el BPM del equipo lo pone el director.</p>`}
      </section>

      <section class="card">
        <div class="card-head"><h2 class="reh-h">${ic('sliders-horizontal', 18)}Pistas</h2>
          ${canUpload ? html`<label class="btn sm">${ic('upload', 14)}Agregar pistas<input type="file" id="tr-in" accept=".mp3,.wav,.m4a,.aac,.ogg,.flac,.aif,.aiff" multiple hidden></label>` : ''}</div>
        <div id="mixer"></div>
        <p class="faint small" style="margin:0;padding:0 20px 16px">El volumen, el silencio, el solo y la velocidad se recuerdan solo en este dispositivo.</p>
      </section>
    </div>`
  );

  const canvas = $('#wave', el);
  const box = $('#wave-box', el);
  const msg = $('#wave-msg', el);

  let player;
  try {
    player = new RehearsalPlayer();
  } catch (e) {
    mount(msg, html`<span>${e.message}</span>`);
    return;
  }
  let raf = 0;
  let saveTimer = 0;
  const cleanup = () => {
    cancelAnimationFrame(raf);
    clearTimeout(saveTimer);
    removeEventListener('hashchange', onHash);
    removeEventListener('resize', draw);
    document.removeEventListener('keydown', onKey);
    player.dispose();
  };
  current = { player, cleanup };
  const onHash = () => {
    if (!location.hash.startsWith(`#/ensayo/${songId}`) || current?.player !== player) stopCurrent();
  };
  addEventListener('hashchange', onHash);

  const arrSel = $('#arr', el);
  if (arrSel) arrSel.onchange = () => go(`/ensayo/${song.id}/${arrSel.value}`);

  // ---------- mezcla ----------
  const gains = () => reh.effectiveGains(tracks, mix.tracks);
  const applyMix = () => {
    player.setGains(gains());
    reh.storeMix(arr.id, mix);
    draw();
  };
  const renderMixer = () => {
    const anySolo = tracks.some((t) => mix.tracks[t.id]?.solo);
    mount(
      $('#mixer', el),
      html`${tracks.length
        ? html`<ul class="list reh-mix">${tracks.map((t) => {
            const m = mix.tracks[t.id] || {};
            const silent = m.mute || (anySolo && !m.solo);
            return html`<li class="${silent ? 'silent' : ''}">
              <div class="grow ellipsis" title="${t.name}">${t.name}</div>
              <button class="mbtn ${m.mute ? 'on mute' : ''}" data-mute="${t.id}" aria-label="Silenciar ${t.name}" aria-pressed="${!!m.mute}">M</button>
              <button class="mbtn ${m.solo ? 'on solo' : ''}" data-solo="${t.id}" aria-label="Solo ${t.name}" aria-pressed="${!!m.solo}">S</button>
              <input type="range" min="0" max="1.5" step="0.01" value="${m.vol ?? 1}" data-vol="${t.id}" aria-label="Volumen ${t.name}">
            </li>`;
          })}
          <li><div class="grow reh-h">${ic('timer', 15)}Clic</div><span class="faint small">${mix.click.on ? '' : 'apagado'}</span>
            <input type="range" min="0" max="1.5" step="0.01" value="${mix.click.vol}" id="click-vol" aria-label="Volumen del clic"></li></ul>`
        : html`<div class="empty" style="padding:22px">${ic('file-audio', 24)}Este arreglo no tiene audio.${canUpload ? ' Agrega la canción completa o varias pistas (voz, guitarra, bajo, batería…) para ensayar con ellas.' : ''}<div class="faint small" style="margin-top:6px">El metrónomo funciona sin audio.</div></div>`}`
    );
    $$('[data-mute]', el).forEach((b) => (b.onclick = () => toggle(b.dataset.mute, 'mute')));
    $$('[data-solo]', el).forEach((b) => (b.onclick = () => toggle(b.dataset.solo, 'solo')));
    $$('[data-vol]', el).forEach(
      (r) =>
        (r.oninput = () => {
          (mix.tracks[r.dataset.vol] ||= {}).vol = Number(r.value);
          applyMix();
        })
    );
    const cv = $('#click-vol', el);
    if (cv)
      cv.oninput = () => {
        mix.click.vol = Number(cv.value);
        sendClick();
        reh.storeMix(arr.id, mix);
      };
  };
  const toggle = (id, k) => {
    const m = (mix.tracks[id] ||= {});
    m[k] = !m[k];
    renderMixer();
    applyMix();
  };

  // ---------- metrónomo ----------
  const sendClick = () => player.setClick({ on: mix.click.on && click.bpm > 0, bpm: click.bpm || 0, beats, offset: click.offset, gain: mix.click.vol });
  const bpmNote = () => {
    $('#bpm-note', el).textContent = click.bpm
      ? `${click.bpm} BPM${mix.rate !== 1 ? ` (a ${Math.round(mix.rate * 100)} % suena a ${Math.round(click.bpm * mix.rate * 10) / 10})` : ''}. Para que el clic caiga con la canción, pon el primer tiempo donde empieza el compás 1.`
      : 'Sin BPM: la canción no lo indica. Escríbelo o tócalo para usar el clic y la cuenta inicial.';
    $('#count', el).disabled = !click.bpm;
  };
  const persistClick = () => {
    sendClick();
    bpmNote();
    if (!canEdit) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        setup = await reh.saveSetup(ctx, arr.id, { click }, setup.version);
      } catch (e) {
        showError(e);
      }
    }, 600);
  };
  $('#count', el).value = String(click.countIn || 0);
  $('#click-on', el).onchange = (e) => {
    mix.click.on = e.target.checked;
    reh.storeMix(arr.id, mix);
    sendClick();
    renderMixer();
  };
  $('#bpm', el).onchange = (e) => {
    const v = e.target.value === '' ? null : Number(e.target.value);
    if (v != null && !(v >= 20 && v <= 320)) {
      toast('El BPM debe estar entre 20 y 320.', 'error');
      e.target.value = click.bpm ?? '';
      return;
    }
    click.bpm = v;
    persistClick();
  };
  $('#tap', el).onclick = () => {
    const t = performance.now() / 1000;
    if (st.taps.length && t - st.taps.at(-1) > 2.5) st.taps = [];
    st.taps.push(t);
    const bpm = reh.tapTempo(st.taps);
    $('#tap-info', el).textContent = bpm ? `${bpm} BPM` : st.taps.length < 3 ? `Toca ${3 - st.taps.length} más…` : 'Toques disparejos, sigue tocando parejo';
    if (bpm) {
      click.bpm = bpm;
      $('#bpm', el).value = bpm;
      persistClick();
    }
  };
  const setOffset = (v) => {
    click.offset = Math.max(0, Math.round(v * 1000) / 1000);
    $('#offset', el).value = fmtTime(click.offset, true);
    persistClick();
  };
  $('#offset', el).onchange = (e) => {
    const v = parseTime(e.target.value);
    if (v == null) {
      toast('Escribe el tiempo como 0:01.5', 'error');
      e.target.value = fmtTime(click.offset, true);
    } else setOffset(v);
  };
  $('#off-here', el).onclick = () => setOffset(player.now());
  $('#off-minus', el).onclick = () => setOffset(click.offset - 0.02);
  $('#off-plus', el).onclick = () => setOffset(click.offset + 0.02);
  $('#count', el).onchange = (e) => {
    click.countIn = Number(e.target.value);
    persistClick();
  };

  // ---------- secciones ----------
  const sections = () => setup.sections || [];
  const duration = () => st.dur || player.state.dur || 0;
  const renderSecs = () => {
    const list = sections();
    const cur = reh.sectionAt(list, player.now());
    mount(
      $('#secs', el),
      html`${list.map(
        (s, i) => html`<button class="sec-chip ${i === cur ? 'on' : ''}" data-sec="${i}" style="--sc:${reh.sectionColor(s.label)}">${s.label}<small class="mono">${fmtTime(s.start)}</small></button>`
      )}
      ${canEdit ? html`<button class="chip" id="mark">${ic('flag', 14)} Marcar sección aquí</button>${list.length ? html`<button class="chip" id="edit-secs">${ic('pencil', 14)} Editar</button>` : ''}` : ''}
      ${!list.length && !canEdit ? html`<span class="faint small">Sin secciones marcadas.</span>` : ''}`
    );
    $$('[data-sec]', el).forEach((b) => (b.onclick = () => jumpSection(Number(b.dataset.sec))));
    const mk = $('#mark', el);
    if (mk) mk.onclick = markSection;
    const ed = $('#edit-secs', el);
    if (ed) ed.onclick = editSections;
  };
  const saveSections = async (list) => {
    try {
      setup = await reh.saveSetup(ctx, arr.id, { sections: list }, setup.version);
      renderSecs();
      updateLoop();
      draw();
    } catch (e) {
      showError(e);
    }
  };
  const labelChoices = () => [...new Set([...(arr.structure || []), ...lib.SECTION_TYPES])];
  const markSection = async () => {
    const at = player.now();
    const label = await modal({
      title: `Sección en ${fmtTime(at, true)}`,
      submit: 'Marcar',
      body: html`<input class="input" name="l" placeholder="Coro, Verso 2…" maxlength="40" autocomplete="off">
        <div class="row wrap" style="gap:6px;margin-top:10px">${labelChoices().map((s) => html`<button type="button" class="chip" data-l="${s}">${s}</button>`)}</div>`,
      onOpen: (f) => $$('[data-l]', f).forEach((b) => (b.onclick = () => ((f.elements.l.value = b.dataset.l), f.requestSubmit()))),
      onSubmit: (f) => f.elements.l.value.trim() || null,
    });
    if (label) await saveSections([...sections(), { start: at, label }]);
  };
  const editSections = async () => {
    const rows = sections().map((s) => ({ ...s }));
    const res = await modal({
      title: 'Secciones',
      wide: true,
      body: html`<p class="faint small" style="margin-top:0">Cada sección dura hasta que empieza la siguiente. «Aquí» la mueve a donde va la canción ahora (${fmtTime(player.now(), true)}).</p>
        <div class="reh-secedit">${rows.map(
          (s, i) => html`<div class="row" data-row="${i}" style="gap:8px;margin-bottom:8px">
            <input class="input" name="l${i}" value="${s.label}" maxlength="40" style="flex:1;min-width:0">
            <input class="input mono" name="t${i}" value="${fmtTime(s.start, true)}" style="width:92px">
            <button type="button" class="btn sm" data-here="${i}">Aquí</button>
            <button type="button" class="btn icon ghost sm danger" data-rm="${i}" aria-label="Quitar">${ic('trash-2', 15)}</button></div>`
        )}</div>`,
      onOpen: (f) => {
        $$('[data-here]', f).forEach((b) => (b.onclick = () => (f.elements['t' + b.dataset.here].value = fmtTime(player.now(), true))));
        $$('[data-rm]', f).forEach((b) => (b.onclick = () => b.closest('[data-row]').remove()));
      },
      onSubmit: (f) => {
        const out = [];
        for (const row of $$('[data-row]', f)) {
          const i = row.dataset.row;
          const t = parseTime(f.elements['t' + i].value);
          if (t == null) throw new Error(`Tiempo no válido en «${f.elements['l' + i].value}». Usa 1:23.4`);
          out.push({ label: f.elements['l' + i].value, start: t });
        }
        return out;
      },
    });
    if (res) await saveSections(res);
  };
  const jumpSection = (i) => {
    const s = sections()[i];
    if (!s) return;
    seek(s.start);
    if (st.secLoop) updateLoop(i);
  };

  // ---------- loop ----------
  const updateLoop = (forceIdx) => {
    let on = false;
    let a = 0;
    let b = 0;
    let info = '';
    if (st.secLoop) {
      const list = sections();
      const idx = forceIdx ?? Math.max(0, reh.sectionAt(list, player.now()));
      const r = reh.sectionRange(list, idx, duration());
      if (r && r.end - r.start > 0.25) {
        on = true;
        a = r.start;
        b = r.end;
        info = `Repitiendo ${list[idx].label}`;
        st.secIdx = idx;
      }
    } else if (st.loop.on && st.loop.a != null && st.loop.b != null) {
      on = true;
      a = Math.min(st.loop.a, st.loop.b);
      b = Math.max(st.loop.a, st.loop.b);
      info = `${fmtTime(a, true)} → ${fmtTime(b, true)}`;
    }
    if (!info && (st.loop.a != null || st.loop.b != null)) info = `A ${st.loop.a != null ? fmtTime(st.loop.a, true) : '—'} · B ${st.loop.b != null ? fmtTime(st.loop.b, true) : '—'}`;
    st.active = on ? { a, b } : null;
    player.setLoop(on, a, b);
    $('#loopab', el).classList.toggle('on', st.loop.on && !st.secLoop);
    $('#loopsec', el).classList.toggle('on', st.secLoop);
    $('#loop-info', el).textContent = info;
    draw();
  };
  $('#seta', el).onclick = () => {
    st.loop.a = player.now();
    if (st.loop.b != null && st.loop.b <= st.loop.a) st.loop.b = null;
    updateLoop();
  };
  $('#setb', el).onclick = () => {
    st.loop.b = player.now();
    if (st.loop.a == null) st.loop.a = 0;
    if (st.loop.b - st.loop.a > 0.25) {
      st.loop.on = true;
      st.secLoop = false;
    }
    updateLoop();
  };
  $('#loopab', el).onclick = () => {
    if (st.loop.a == null || st.loop.b == null) return toast('Marca A y B mientras suena la canción.');
    st.loop.on = !st.loop.on;
    if (st.loop.on) st.secLoop = false;
    updateLoop();
  };
  $('#loopsec', el).onclick = () => {
    if (!sections().length) return toast(canEdit ? 'Primero marca las secciones con «Marcar sección aquí».' : 'Esta canción todavía no tiene secciones marcadas.');
    st.secLoop = !st.secLoop;
    if (st.secLoop) st.loop.on = false;
    updateLoop();
  };

  // ---------- transporte ----------
  const seek = (sec) => {
    const d = duration();
    player.seek(Math.max(0, d ? Math.min(d, sec) : sec));
    draw();
    renderSecs();
  };
  const togglePlay = async () => {
    if (player.state.playing || player.state.counting) player.pause();
    else {
      const count = click.bpm > 0 ? (click.countIn || 0) * beats : 0;
      await player.play(count).catch(showError);
    }
  };
  $('#play', el).onclick = togglePlay;
  $('#back5', el).onclick = () => seek(player.now() - 5);
  $('#fwd5', el).onclick = () => seek(player.now() + 5);
  $('#prev', el).onclick = () => {
    const list = sections();
    const t = player.now();
    const i = reh.sectionAt(list, t);
    if (i < 0) return seek(0);
    if (t - list[i].start > 2 || i === 0) jumpSection(i);
    else jumpSection(i - 1);
  };
  $('#next', el).onclick = () => {
    const list = sections();
    const i = reh.sectionAt(list, player.now());
    if (i + 1 < list.length) jumpSection(i + 1);
  };
  const rate = $('#rate', el);
  const setRate = (v) => {
    mix.rate = Math.max(0.5, Math.min(1.2, v));
    rate.value = Math.round(mix.rate * 100);
    $('#rate-v', el).textContent = `${Math.round(mix.rate * 100)} %`;
    player.setRate(mix.rate);
    reh.storeMix(arr.id, mix);
    bpmNote();
  };
  rate.oninput = () => setRate(Number(rate.value) / 100);
  $('#rate-reset', el).onclick = () => setRate(1);
  const onKey = (e) => {
    if (e.target.closest('input,select,textarea,[contenteditable]') || document.querySelector('.scrim')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') seek(player.now() - 5);
    else if (e.key === 'ArrowRight') seek(player.now() + 5);
  };
  document.addEventListener('keydown', onKey);

  // ---------- onda ----------
  const css = getComputedStyle(document.documentElement);
  const col = (n, d) => css.getPropertyValue(n).trim() || d;
  function draw() {
    const w = box.clientWidth;
    const h = box.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const d = duration();
    const top = 20;
    const mid = top + (h - top) / 2;
    const amp = (h - top) / 2 - 4;
    if (!d) return;
    const x = (t) => (t / d) * w;
    // secciones
    const list = sections();
    list.forEach((s, i) => {
      const r = reh.sectionRange(list, i, d);
      const c = reh.sectionColor(s.label);
      g.fillStyle = c + '22';
      g.fillRect(x(r.start), top, x(r.end) - x(r.start), h - top);
      g.fillStyle = c;
      g.fillRect(x(r.start), 0, Math.max(1, x(r.end) - x(r.start) - 1), 16);
      g.fillStyle = '#111';
      g.font = '600 10px system-ui, sans-serif';
      const lw = x(r.end) - x(r.start) - 6;
      if (lw > 14) {
        g.save();
        g.beginPath();
        g.rect(x(r.start), 0, lw + 3, 16);
        g.clip();
        g.fillText(s.label, x(r.start) + 4, 12);
        g.restore();
      }
    });
    // onda: el máximo de las pistas que suenan, con su volumen
    const gs = gains();
    const pos = player.now();
    const gold = col('--gold', '#c9a961');
    const dim = col('--text-3', '#666');
    for (let px = 0; px < w; px++) {
      const t0 = (px / w) * d;
      const t1 = ((px + 1) / w) * d;
      let v = 0;
      for (const t of tracks) {
        const p = player.peaks.get(t.id);
        if (!p) continue;
        const gain = Math.sqrt(gs[t.id] ?? 1);
        const b0 = Math.floor(t0 / 0.02);
        const b1 = Math.max(b0 + 1, Math.ceil(t1 / 0.02));
        for (let b = b0; b < b1 && b < p.peaks.length; b++) v = Math.max(v, (p.peaks[b] / 255) * gain);
      }
      const hh = Math.max(0.5, Math.min(1, v) * amp);
      g.fillStyle = t0 < pos ? gold : dim;
      g.fillRect(px, mid - hh, 1, hh * 2);
    }
    // loop
    if (st.active) {
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(x(st.active.a), top, x(st.active.b) - x(st.active.a), h - top);
      g.fillStyle = gold;
      g.fillRect(x(st.active.a) - 1, top, 2, h - top);
      g.fillRect(x(st.active.b) - 1, top, 2, h - top);
    } else {
      g.fillStyle = gold;
      for (const [t, lbl] of [[st.loop.a, 'A'], [st.loop.b, 'B']]) {
        if (t == null) continue;
        g.fillRect(x(t) - 0.5, top, 1, h - top);
        g.font = '700 10px system-ui, sans-serif';
        g.fillText(lbl, x(t) + 3, top + 11);
      }
    }
    // cabezal
    g.fillStyle = col('--text', '#fff');
    g.fillRect(Math.round(x(pos)) - 1, 0, 2, h);
  }
  addEventListener('resize', draw);
  const seekFromEvent = (e) => {
    const d = duration();
    if (!d) return;
    const r = canvas.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * d);
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    seekFromEvent(e);
    const move = (ev) => seekFromEvent(ev);
    const up = () => {
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
  });

  // ---------- refresco ----------
  let lastSec = -1;
  let lastPlaying = null;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    const s = player.state;
    const now = player.now();
    const playing = s.playing || s.counting;
    if (playing !== lastPlaying) {
      lastPlaying = playing;
      const b = $('#play', el);
      b.innerHTML = ic(playing ? 'pause' : 'play', 26).__raw;
      b.setAttribute('aria-label', playing ? 'Pausa' : 'Reproducir');
    }
    $('#cur', el).textContent = s.counting ? 'Cuenta…' : fmtTime(now);
    if (Math.abs(now - lastSec) > 0.03 || !playing) {
      lastSec = now;
      draw();
      const list = sections();
      const i = reh.sectionAt(list, now);
      $('#sec-now', el).textContent = i >= 0 ? list[i].label : '';
      const on = $('.sec-chip.on', el);
      if ((on ? Number(on.dataset.sec) : -1) !== i) renderSecs();
    }
  };

  player.onended = () => draw();

  // ---------- carga ----------
  renderMixer();
  renderSecs();
  bpmNote();
  setRate(mix.rate);
  sendClick();
  updateLoop();
  raf = requestAnimationFrame(tick);

  const input = $('#tr-in', el);
  if (input)
    input.onchange = async () => {
      let ok = 0;
      for (const f of input.files) {
        try {
          await lib.addFile(ctx, song.id, f, { arrangementId: arr.id });
          ok++;
        } catch (e) {
          showError(e);
        }
      }
      if (ok) {
        toast(`${ok} pista${ok > 1 ? 's' : ''} agregada${ok > 1 ? 's' : ''}`);
        rehearsalView(el, [song.id, arr.id], { ctx });
      }
    };

  if (tracks.length) {
    mount(msg, html`<span>Preparando audio…</span>`);
    const errors = await player.load(
      tracks.map((t) => ({ ...t, getBlob: () => lib.getFileBlob(ctx, t.id) })),
      gains(),
      (i, n, name) => {
        if (current?.player !== player) return;
        mount(msg, i < n ? html`<span>Preparando ${n > 1 ? `pista ${i + 1} de ${n}: ` : ''}${name || ''}…</span>` : '');
      }
    );
    if (current?.player !== player) return;
    st.dur = Math.max(0, ...[...player.peaks.values()].map((p) => p.duration));
    $('#dur', el).textContent = st.dur ? fmtTime(st.dur) : '';
    if (errors.length) {
      mount(msg, html`<span>No se pudo leer: ${errors.map((e) => e.name).join(', ')}. Prueba con MP3, WAV o M4A.</span>`);
      msg.classList.add('err');
    }
    st.loaded = true;
    draw();
  }
}
