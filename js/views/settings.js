// Configuración: perfil, apariencia, seguridad, iglesia, permisos y hoja de ruta.
import * as auth from '../core/auth.js';
import * as tenancy from '../core/tenancy.js';
import { ROLES, MODULES, LEVEL_NAMES, matrixFor, can, LEVEL } from '../core/permissions.js';
import { html, ic, mount, $, $$, formData, toast, showError, avatar, modal } from '../ui/dom.js';
import { churchForms, bindChurchForms } from './welcome.js';
import { go, app, applyTheme } from '../main.js';

export const INSTRUMENTS = ['Voz', 'Coros', 'Piano', 'Teclados', 'Guitarra acústica', 'Guitarra eléctrica', 'Bajo', 'Batería', 'Percusión', 'Violín', 'Trompeta', 'Saxofón', 'Audio', 'Proyección'];

const SECTIONS = [
  ['perfil', 'Perfil', 'users'],
  ['apariencia', 'Apariencia', 'sun'],
  ['seguridad', 'Seguridad', 'key-round'],
  ['iglesia', 'Iglesia', 'church', (ctx) => can(ctx.membership, ctx.church, 'settings', LEVEL.manage)],
  ['permisos', 'Permisos', 'shield', (ctx) => can(ctx.membership, ctx.church, 'settings', LEVEL.manage)],
  ['iglesias', 'Mis iglesias', 'arrow-up-down'],
  ['acerca', 'Hoja de ruta', 'list-music'],
];

export async function settingsView(el, [sec = 'perfil'], ctxApp) {
  const { ctx } = ctxApp;
  const visible = SECTIONS.filter(([, , , cond]) => !cond || cond(ctx));
  if (!visible.find(([k]) => k === sec)) sec = 'perfil';
  mount(
    el,
    html`<div class="page-head"><h1>Configuración</h1></div>
    <div class="tabs">${visible.map(([k, label]) => html`<button data-s="${k}" class="${k === sec ? 'on' : ''}">${label}</button>`)}</div>
    <div id="sec"></div>
    <button class="btn ghost" id="logout" style="margin-top:28px">${ic('log-out', 16)}Cerrar sesión</button>`
  );
  $$('[data-s]', el).forEach((b) => (b.onclick = () => go(`/ajustes/${b.dataset.s}`)));
  $('#logout', el).onclick = () => auth.logout();
  const box = $('#sec', el);
  await { perfil, apariencia, seguridad, iglesia, permisos, iglesias, acerca }[sec](box, ctx);
}

async function perfil(box, ctx) {
  const u = app.user;
  mount(
    box,
    html`<form class="card card-pad stack" id="f" style="max-width:720px" novalidate>
      <div class="row" style="gap:18px">
        <span id="av">${avatar(u, 'lg')}</span>
        <div class="row wrap">
          <label class="btn sm">${ic('upload', 14)}Cambiar foto<input type="file" accept="image/*" id="photo" hidden></label>
          ${u.photo ? html`<button type="button" class="btn sm ghost" id="nophoto">Quitar</button>` : ''}
        </div>
      </div>
      <div class="grid-2">
        <label class="field"><span>Nombre</span><input class="input" name="name" value="${u.name}"></label>
        <label class="field"><span>Correo</span><input class="input" value="${u.email}" disabled></label>
      </div>
      <div class="field"><span>Mis instrumentos</span><div class="grid-3" style="gap:8px">${INSTRUMENTS.map(
        (i) => html`<label class="check"><input type="checkbox" name="ins_${i}" ${u.instruments.includes(i) ? 'checked' : ''}>${i}</label>`
      )}</div></div>
      <div class="field"><span>Notificaciones</span>
        <label class="check"><input type="checkbox" name="n_songs" ${u.prefs.notify?.songs !== false ? 'checked' : ''}>Cambios en canciones y tonalidades</label>
        <label class="check" style="margin-top:6px"><input type="checkbox" name="n_schedule" ${u.prefs.notify?.schedule !== false ? 'checked' : ''}>Cambios de horario y repertorio</label>
      </div>
      <div class="field"><span>Mis roles en ${ctx.church.name}</span><div class="row wrap" style="gap:6px">${ctx.membership.roles.map((r) => html`<span class="tag">${ROLES[r].name}</span>`)}</div></div>
      <div class="err"></div>
      <div><button class="btn primary">Guardar perfil</button></div>
    </form>`
  );
  $('#photo', box).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const photo = await resizeImage(file, 256);
      await auth.updateProfile(u.id, { photo });
      perfil(box, ctx);
      go('/ajustes/perfil');
    } catch (err) {
      showError(err);
    }
  };
  const np = $('#nophoto', box);
  if (np) np.onclick = async () => {
    await auth.updateProfile(u.id, { photo: null });
    go('/ajustes/perfil');
  };
  $('#f', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    try {
      await auth.updateProfile(u.id, {
        name: d.name,
        instruments: INSTRUMENTS.filter((i) => d[`ins_${i}`]),
        prefs: { notify: { songs: d.n_songs, schedule: d.n_schedule } },
      });
      toast('Perfil guardado');
      go('/ajustes/perfil');
    } catch (err) {
      $('.err', box).textContent = err.message;
    }
  });
}

function resizeImage(file, size) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Elige una imagen.'));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const s = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    img.src = URL.createObjectURL(file);
  });
}

async function apariencia(box) {
  const u = app.user;
  const opt = (name, val, label, cur) => html`<label class="check"><input type="radio" name="${name}" value="${val}" ${cur === val ? 'checked' : ''}>${label}</label>`;
  mount(
    box,
    html`<form class="card card-pad stack" id="f" style="max-width:720px">
      <div class="field"><span>Tema</span><div class="row" style="gap:20px">${opt('theme', 'dark', 'Oscuro', u.prefs.theme)}${opt('theme', 'light', 'Claro', u.prefs.theme)}</div></div>
      <div class="field"><span>Cifrado preferido</span><div class="row wrap" style="gap:20px">
        ${opt('notation', 'american', 'Americano (C D E)', u.prefs.notation)}${opt('notation', 'latin', 'Latino (Do Re Mi)', u.prefs.notation)}${opt('notation', 'numbers', 'Numérico (1 2 3)', u.prefs.notation)}</div>
        <small class="faint">Se aplicará en el editor de acordes y el atril (fases 3 y 4).</small></div>
      <div class="field"><span>Alteraciones al transponer</span><div class="row wrap" style="gap:20px">
        ${opt('accidentals', 'auto', 'Según la tonalidad', u.prefs.accidentals)}${opt('accidentals', 'sharps', 'Sostenidos (♯)', u.prefs.accidentals)}${opt('accidentals', 'flats', 'Bemoles (♭)', u.prefs.accidentals)}</div></div>
    </form>`
  );
  $('#f', box).addEventListener('change', async (e) => {
    const prefs = { [e.target.name]: e.target.value };
    await auth.updateProfile(u.id, { prefs });
    if (e.target.name === 'theme') applyTheme(e.target.value);
    toast('Preferencia guardada');
  });
}

async function seguridad(box) {
  mount(
    box,
    html`<div class="grid-2" style="align-items:start;max-width:900px">
    <form class="card card-pad stack" id="pw" novalidate>
      <h2>Cambiar contraseña</h2>
      <label class="field"><span>Contraseña actual</span><input class="input" type="password" name="current" autocomplete="current-password"></label>
      <label class="field"><span>Nueva contraseña</span><input class="input" type="password" name="next" autocomplete="new-password"></label>
      <div class="err"></div>
      <div><button class="btn primary">Cambiar</button></div>
    </form>
    <section class="card card-pad stack">
      <h2>Códigos de recuperación</h2>
      <p class="muted small" style="margin:6px 0 0">Si perdiste tus códigos, genera unos nuevos. Los anteriores dejan de funcionar.</p>
      <div><button class="btn" id="codes">${ic('key-round', 16)}Generar nuevos códigos</button></div>
    </section></div>`
  );
  $('#pw', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await auth.changePassword(app.user.id, formData(e.target));
      e.target.reset();
      $('.err', e.target).textContent = '';
      toast('Contraseña cambiada');
    } catch (err) {
      $('.err', e.target).textContent = err.message;
    }
  });
  $('#codes', box).onclick = async () => {
    const codes = await auth.newRecoveryCodes(app.user.id);
    modal({
      title: 'Nuevos códigos de recuperación',
      submit: 'Listo',
      cancel: null,
      body: html`<p class="muted small" style="margin-top:0">Guárdalos en un lugar seguro. Cada uno sirve una vez.</p><div class="codes">${codes.map((c) => html`<span>${c}</span>`)}</div>`,
    });
  };
}

async function iglesia(box, ctx) {
  const c = ctx.church;
  mount(
    box,
    html`<form class="card card-pad stack" id="f" style="max-width:720px" novalidate>
      <div class="grid-2">
        <label class="field"><span>Nombre</span><input class="input" name="name" value="${c.name}"></label>
        <label class="field"><span>Ciudad</span><input class="input" name="city" value="${c.city}"></label>
      </div>
      <label class="field"><span>Categorías de canciones (una por línea)</span><textarea class="input" name="categories" rows="6">${(c.categories || []).join('\n')}</textarea></label>
      <div class="err"></div>
      <div><button class="btn primary">Guardar</button></div>
    </form>`
  );
  $('#f', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    try {
      await tenancy.updateChurch(ctx, { name: d.name, city: d.city, categories: d.categories.split('\n') });
      toast('Iglesia actualizada');
    } catch (err) {
      $('.err', e.target).textContent = err.message;
    }
  });
}

async function permisos(box, ctx) {
  const mx = matrixFor(ctx.church);
  const mods = Object.entries(MODULES);
  mount(
    box,
    html`<section class="card">
      <div class="card-head"><div><h2>Permisos por rol</h2><p class="faint small" style="margin:2px 0 0">Define qué puede hacer cada rol en cada módulo de ${ctx.church.name}. Si alguien tiene varios roles, recibe el permiso más alto.</p></div></div>
      <div class="matrix-wrap"><table class="matrix">
        <thead><tr><th>Rol</th>${mods.map(([, n]) => html`<th>${n}</th>`)}</tr></thead>
        <tbody>${Object.entries(ROLES).map(
          ([r, role]) => html`<tr><td><b>${role.name}</b></td>${mods.map(
            ([m]) => html`<td><select class="input" data-r="${r}" data-m="${m}" ${r === 'admin' ? 'disabled' : ''}>${LEVEL_NAMES.map(
              (n, i) => html`<option value="${i}" ${mx[r][m] === i ? 'selected' : ''}>${n}</option>`
            )}</select></td>`
          )}</tr>`
        )}</tbody></table></div>
      <div class="row" style="padding:14px 20px;border-top:1px solid var(--line)">
        <button class="btn primary" id="save">Guardar permisos</button>
        <button class="btn ghost" id="reset">Restablecer valores por defecto</button>
      </div>
    </section>`
  );
  $('#save', box).onclick = async () => {
    const out = {};
    $$('select[data-r]', box).forEach((s) => {
      (out[s.dataset.r] ||= {})[s.dataset.m] = Number(s.value);
    });
    try {
      await tenancy.updateChurch(ctx, { permissions: out });
      toast('Permisos guardados');
    } catch (e) {
      showError(e);
    }
  };
  $('#reset', box).onclick = async () => {
    await tenancy.updateChurch(ctx, { permissions: {} });
    permisos(box, ctx);
    toast('Permisos restablecidos');
  };
}

async function iglesias(box) {
  const list = await tenancy.myChurches(app.user.id);
  mount(
    box,
    html`<section class="card" style="margin-bottom:18px"><ul class="list">${list.map(
      ({ church, membership }) => html`<li>${ic('church', 18)}<div class="grow"><b>${church.name}</b><div class="faint small">${membership.roles.map((r) => ROLES[r].name).join(' · ')}</div></div>
        ${church.id === app.ctx.church.id ? html`<span class="tag" style="color:var(--gold)">Activa</span>` : html`<button class="btn sm" data-sw="${church.id}">Cambiar</button>`}</li>`
    )}</ul></section>
    ${churchForms()}`
  );
  $$('[data-sw]', box).forEach((b) => (b.onclick = () => tenancy.switchChurch(b.dataset.sw)));
  bindChurchForms(box);
}

async function acerca(box) {
  const phases = [
    ['1', 'Diseño, arquitectura, cuentas, iglesias, roles y permisos', 'Listo'],
    ['2', 'Biblioteca: canciones, arreglos, archivos y buscador', 'Listo'],
    ['3', 'Music Stand: lector PDF, anotaciones, pedales Bluetooth', 'Listo'],
    ['4', 'Cifrados: editor, transposición, cifrado latino y numérico, importador de PDF/Word/fotos', 'Listo'],
    ['5', 'Reproductor de ensayo, metrónomo, afinador, loop A-B', 'Siguiente'],
    ['6', 'Calendario, servicios, repertorios y equipos', ''],
    ['7', 'Sincronización en vivo y modo escenario', ''],
    ['8', 'Producción, multitracks y pantallas de proyección', ''],
    ['9', 'Inteligencia artificial, estadísticas y herramientas avanzadas', ''],
  ];
  mount(
    box,
    html`<section class="card" style="max-width:820px"><ul class="list">${phases.map(
      ([n, t, s]) => html`<li><span class="key-badge">${n}</span><span class="grow">${t}</span>${s ? html`<span class="tag" style="${s === 'Listo' ? 'color:var(--ok)' : 'color:var(--gold)'}">${s}</span>` : ''}</li>`
    )}</ul></section>
    <p class="faint small" style="max-width:820px">Los datos se guardan en este dispositivo (IndexedDB) y la app funciona sin internet. El servidor (Supabase) ya tiene su esquema listo en el repositorio; al conectarlo se sincronizan cuentas, iglesias y archivos entre dispositivos.</p>`
  );
}
