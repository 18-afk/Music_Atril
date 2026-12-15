// Primer paso tras registrarse: crear una iglesia o unirse con un código.
import * as tenancy from '../core/tenancy.js';
import * as auth from '../core/auth.js';
import { html, ic, mount, $, formData, toast } from '../ui/dom.js';
import { brandMark } from '../ui/brand.js';
import { app, go } from '../main.js';

export function churchForms() {
  return html`
  <div class="grid-2" style="align-items:start">
    <form class="card card-pad stack" id="create" novalidate>
      <div class="row">${ic('church', 20)}<h2>Crear una iglesia</h2></div>
      <p class="muted small" style="margin-top:6px">Serás administrador. Luego invitas a tu equipo.</p>
      <label class="field"><span>Nombre de la iglesia o ministerio</span><input class="input" name="name" required></label>
      <label class="field"><span>Ciudad (opcional)</span><input class="input" name="city"></label>
      <div class="err"></div>
      <button class="btn primary">Crear iglesia</button>
    </form>
    <form class="card card-pad stack" id="join" novalidate>
      <div class="row">${ic('user-plus', 20)}<h2>Unirme con un código</h2></div>
      <p class="muted small" style="margin-top:6px">Pídele el código de invitación a tu director o administrador.</p>
      <label class="field"><span>Código</span><input class="input mono" name="code" placeholder="ABCD-EFGH" autocapitalize="characters" required></label>
      <div class="err"></div>
      <button class="btn">Unirme</button>
    </form>
  </div>`;
}

export function bindChurchForms(el) {
  const handle = (id, fn) => {
    const f = $(id, el);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      $('.err', f).textContent = '';
      try {
        await fn(formData(f));
      } catch (err) {
        $('.err', f).textContent = err.message;
      }
    });
  };
  handle('#create', async (d) => {
    const { church } = await tenancy.createChurch(app.user, d);
    toast(`«${church.name}» creada`);
    go('/');
  });
  handle('#join', async (d) => {
    const { church } = await tenancy.joinWithCode(app.user, d.code);
    toast(`Te uniste a «${church.name}»`);
    go('/');
  });
}

export function welcomeView(root) {
  mount(
    root,
    html`<div class="page" style="max-width:860px;padding-top:56px">
      <div class="row" style="justify-content:space-between;margin-bottom:36px">
        <div class="row">${brandMark(36)}<b>Music Atril</b></div>
        <button class="btn ghost" id="out">${ic('log-out', 16)}Salir</button>
      </div>
      <h1>Hola, ${app.user.name.split(' ')[0]}</h1>
      <p class="muted" style="margin:6px 0 28px">Para empezar, crea el espacio de tu iglesia o únete al de tu equipo.</p>
      ${churchForms()}
    </div>`
  );
  bindChurchForms(root);
  $('#out', root).onclick = () => auth.logout();
}
