// Pantallas de acceso: iniciar sesión, crear cuenta y recuperar contraseña.
import * as auth from '../core/auth.js';
import { html, ic, mount, $, formData, toast } from '../ui/dom.js';
import { brandMark } from '../ui/brand.js';
import { app, go, render } from '../main.js';

const STAFF = `<svg class="staff" viewBox="0 0 800 160" preserveAspectRatio="none"><g stroke="#c9a961" stroke-width="1.2">
${[0, 1, 2, 3, 4].map((i) => `<line x1="0" x2="800" y1="${30 + i * 22}" y2="${30 + i * 22}"/>`).join('')}</g>
<g fill="#c9a961">${[
  [90, 107], [160, 96], [230, 85], [300, 96], [370, 74], [440, 63], [510, 74], [580, 85], [650, 63], [720, 52],
].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="11" ry="8" transform="rotate(-20 ${x} ${y})"/><rect x="${x + 9}" y="${y - 58}" width="2.4" height="58"/>`).join('')}</g></svg>`;

function frame(inner) {
  return html`<div class="auth">
    <section class="auth-art">
      <div class="row">${brandMark(34)}<b style="letter-spacing:.04em">Music Atril</b></div>
      ${{ __raw: STAFF }}
      <div>
        <h1>El atril, la biblioteca y el ensayo de tu equipo, <em>en un solo lugar.</em></h1>
        <p class="muted" style="max-width:420px;margin-top:14px;color:#a7a6a2">Canciones, arreglos, tonalidades y material para cada músico, disponible en tu iPad, teléfono o computadora — incluso sin internet.</p>
      </div>
    </section>
    <section class="auth-form"><div class="auth-box">${inner}</div></section>
  </div>`;
}

export function authView(root, path) {
  if (path === '/registro') return registerView(root);
  if (path === '/recuperar') return recoverView(root);
  mount(
    root,
    frame(html`
    <div class="row" style="margin-bottom:28px">${brandMark(40)}<b style="letter-spacing:.04em">Music Atril</b></div>
    <h2>Iniciar sesión</h2>
    <p class="muted" style="margin:0 0 24px">Entra con tu cuenta del equipo.</p>
    <form class="stack" id="f" novalidate>
      <label class="field"><span>Correo</span><input class="input" name="email" type="email" autocomplete="email" required></label>
      <label class="field"><span>Contraseña</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <div class="err"></div>
      <button class="btn primary" style="width:100%;height:42px">Entrar</button>
    </form>
    <div class="row" style="justify-content:space-between;margin-top:18px" >
      <a class="small muted" href="#/recuperar">¿Olvidaste tu contraseña?</a>
      <a class="small" style="color:var(--gold)" href="#/registro">Crear cuenta</a>
    </div>`)
  );
  bind(root, async (d) => {
    await auth.login(d);
  });
}

function registerView(root) {
  mount(
    root,
    frame(html`
    <h2>Crear cuenta</h2>
    <p class="muted" style="margin:0 0 24px">Después podrás crear tu iglesia o unirte con un código de invitación.</p>
    <form class="stack" id="f" novalidate>
      <label class="field"><span>Nombre</span><input class="input" name="name" autocomplete="name" required></label>
      <label class="field"><span>Correo</span><input class="input" name="email" type="email" autocomplete="email" required></label>
      <label class="field"><span>Contraseña</span><input class="input" name="password" type="password" autocomplete="new-password" required>
        <small class="faint">Mínimo 8 caracteres, con letras y números.</small></label>
      <div class="err"></div>
      <button class="btn primary" style="width:100%;height:42px">Crear cuenta</button>
    </form>
    <p class="small muted" style="margin-top:18px">¿Ya tienes cuenta? <a style="color:var(--gold)" href="#/">Inicia sesión</a></p>`)
  );
  bind(root, async (d) => {
    app.hold = true;
    try {
      const { recoveryCodes } = await auth.register(d);
      showCodes(root, recoveryCodes);
    } catch (e) {
      app.hold = false;
      throw e;
    }
  });
}

function showCodes(root, codes) {
  mount(
    root,
    frame(html`
    <h2>Guarda tus códigos de recuperación</h2>
    <p class="muted" style="margin:0 0 20px">Si olvidas tu contraseña, uno de estos códigos te deja crear una nueva. Cada código sirve una sola vez y no los volverás a ver.</p>
    <div class="codes">${codes.map((c) => html`<span>${c}</span>`)}</div>
    <div class="row" style="margin-top:20px">
      <button class="btn" id="copy">${ic('copy', 16)}Copiar</button>
      <button class="btn" id="dl">${ic('download', 16)}Descargar</button>
    </div>
    <button class="btn primary" id="go" style="width:100%;height:42px;margin-top:20px">Ya los guardé, continuar</button>`)
  );
  const text = `Music Atril — códigos de recuperación\n\n${codes.join('\n')}\n`;
  $('#copy', root).onclick = async () => {
    await navigator.clipboard.writeText(text);
    toast('Códigos copiados');
  };
  $('#dl', root).onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = 'music-atril-codigos.txt';
    a.click();
  };
  $('#go', root).onclick = () => {
    app.hold = false;
    go('/');
  };
}

function recoverView(root) {
  mount(
    root,
    frame(html`
    <h2>Recuperar contraseña</h2>
    <p class="muted" style="margin:0 0 24px">Usa uno de los códigos de recuperación que guardaste al crear tu cuenta.</p>
    <form class="stack" id="f" novalidate>
      <label class="field"><span>Correo</span><input class="input" name="email" type="email" autocomplete="email" required></label>
      <label class="field"><span>Código de recuperación</span><input class="input mono" name="code" placeholder="XXXXX-XXXXX" autocomplete="one-time-code" required></label>
      <label class="field"><span>Nueva contraseña</span><input class="input" name="newPassword" type="password" autocomplete="new-password" required></label>
      <div class="err"></div>
      <button class="btn primary" style="width:100%;height:42px">Cambiar contraseña</button>
    </form>
    <p class="small muted" style="margin-top:18px"><a style="color:var(--gold)" href="#/">Volver a iniciar sesión</a></p>`)
  );
  bind(root, async (d) => {
    const r = await auth.resetPassword(d);
    toast(`Contraseña cambiada. Te quedan ${r.remainingCodes} códigos.`);
    await auth.login({ email: d.email, password: d.newPassword });
    go('/');
  });
}

function bind(root, fn) {
  const f = $('#f', root);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button.primary', f);
    btn.disabled = true;
    $('.err', f).textContent = '';
    try {
      await fn(formData(f));
    } catch (err) {
      $('.err', f).textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
}

export { render };
