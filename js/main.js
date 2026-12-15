// Punto de entrada: sesión, iglesia activa, enrutador y estructura de la app.
import * as auth from './core/auth.js';
import { openDB, StorageBlockedError } from './core/db.js';
import { storageBlocked } from './core/kv.js';
import * as tenancy from './core/tenancy.js';
import * as activity from './core/activity.js';
import { on } from './core/events.js';
import { can, LEVEL } from './core/permissions.js';
import { html, ic, mount, avatar, $, $$, showError, esc } from './ui/dom.js';
import { brandMark } from './ui/brand.js';

import { authView } from './views/auth.js';
import { welcomeView } from './views/welcome.js';
import { homeView } from './views/home.js';
import { libraryView } from './views/library.js';
import { songView, songFormView } from './views/song.js';
import { importerView } from './views/importer.js';
import { teamView } from './views/team.js';
import { settingsView } from './views/settings.js';
import { standListView, standView, closeStand } from './views/stand.js';
import { chartEditorView, chartStageView } from './views/chart.js';
import { rehearsalView } from './views/rehearsal.js';

const root = document.getElementById('root');
export const app = { user: null, ctx: null };

const NAV = [
  { path: '/', label: 'Inicio', icon: 'house' },
  { path: '/biblioteca', label: 'Biblioteca', icon: 'library-big', module: 'library' },
  { path: '/atril', label: 'Music Stand', icon: 'book-open', module: 'stand', short: 'Atril' },
  { path: '/equipo', label: 'Equipo', icon: 'users', module: 'teams' },
  { path: '/ajustes', label: 'Configuración', icon: 'settings' },
];

const ROUTES = [
  [/^\/$/, homeView, 'Inicio'],
  [/^\/biblioteca$/, libraryView, 'Biblioteca'],
  [/^\/cancion\/nueva$/, songFormView, 'Nueva canción'],
  [/^\/importar$/, importerView, 'Importar canción'],
  [/^\/cancion\/([\w-]+)\/editar$/, songFormView, 'Editar canción'],
  [/^\/cancion\/([\w-]+)$/, songView, 'Canción'],
  [/^\/cancion\/([\w-]+)\/cifrado\/([\w-]+)$/, chartEditorView, 'Editor de cifrado'],
  [/^\/cifrado\/([\w-]+)$/, chartStageView, 'Cifrado', { bare: true }],
  [/^\/ensayo\/([\w-]+)(?:\/([\w-]+))?$/, rehearsalView, 'Ensayo'],
  [/^\/equipo$/, teamView, 'Equipo'],
  [/^\/atril$/, standListView, 'Music Stand'],
  [/^\/atril\/([\w:%-]+)$/, standView, 'Atril', { bare: true }],
  [/^\/ajustes(?:\/(\w+))?$/, settingsView, 'Configuración'],
];

export function go(path) {
  if (location.hash === '#' + path) render();
  else location.hash = path;
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  try {
    localStorage.setItem('ma.theme', document.documentElement.dataset.theme);
  } catch {}
}

function currentPath() {
  return decodeURIComponent(location.hash.replace(/^#/, '') || '/');
}

let renderSeq = 0;

export async function render() {
  const seq = ++renderSeq;
  const path = currentPath();
  try {
    await openDB();
    if (storageBlocked()) throw new StorageBlockedError();
    const user = await auth.currentUser();
    if (seq !== renderSeq) return;
    app.user = user;
    if (!app.user) {
      app.ctx = null;
      return authView(root, path);
    }
    applyTheme(app.user.prefs?.theme);
    const ctx = await tenancy.context(app.user);
    if (seq !== renderSeq) return;
    app.ctx = ctx;
    if (!app.ctx) return welcomeView(root);

    const [pathOnly, query = ''] = path.split('?');
    const match = ROUTES.map(([re, view, title, opts]) => [pathOnly.match(re), view, title, opts || {}]).find(([m]) => m);
    if (!match) return go('/');
    const [m, view, title, opts] = match;
    if (opts.bare) {
      document.title = `${title} · Music Atril`;
      return view(root, [...m.slice(1), query], app);
    }
    leaveBare();
    if (!(await shell(title, pathOnly, seq))) return;
    await view($('#view'), [...m.slice(1), query], app);
  } catch (e) {
    if (e instanceof StorageBlockedError || e?.name === 'SecurityError') return storageHelp(e);
    showError(e);
  }
}

/** Pantalla de ayuda cuando el navegador no deja guardar datos (no se finge que funciona). */
function storageHelp(e) {
  console.warn('Almacenamiento bloqueado', e?.cause || e);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  mount(
    root,
    html`<div style="padding:16px"><div class="card card-pad stack" style="max-width:520px;margin:10vh auto">
      <div class="row">${brandMark()}<b>Music Atril</b></div>
      <h2 style="margin:0">El navegador está bloqueando el almacenamiento</h2>
      <p class="muted" style="margin:0">Music Atril guarda tu biblioteca en este dispositivo, y este navegador no le está dando permiso. Sin eso no puede funcionar.</p>
      ${ios
        ? html`<ol class="muted" style="margin:0;padding-left:20px;display:grid;gap:6px">
            <li>Abre <b>Ajustes</b> del iPhone o iPad → <b>Apps</b> → <b>Safari</b> (en versiones anteriores, <b>Ajustes → Safari</b>).</li>
            <li>Desactiva <b>Bloquear todas las cookies</b>.</li>
            <li>Si estás en una pestaña de <b>Navegación privada</b>, ábrela en una pestaña normal.</li>
            <li>Vuelve aquí y recarga la página.</li>
          </ol>`
        : html`<p class="muted" style="margin:0">Permite las cookies y los datos de sitios para esta página, sal del modo privado o incógnito y recarga.</p>`}
      <div><button class="btn primary" onclick="location.reload()">Recargar</button></div>
    </div></div>`
  );
}

// Al salir del atril (vista a pantalla completa) se libera su memoria.
function leaveBare() {
  document.title = 'Music Atril';
  closeStand();
}

async function shell(title, path, seq) {
  const { user, ctx } = app;
  const notes = await activity.forUser(user.id, ctx.church.id);
  if (seq !== renderSeq) return false;
  const unread = notes.filter((n) => !n.read).length;
  const items = NAV.filter((n) => !n.module || can(ctx.membership, ctx.church, n.module, LEVEL.view));
  const active = (n) => (n.path === '/' ? path === '/' : path.startsWith(n.path) || (n.path === '/biblioteca' && (path.startsWith('/cancion') || path.startsWith('/importar') || path.startsWith('/ensayo'))));

  mount(
    root,
    html`
    ${navigator.onLine ? '' : html`<div class="offline">Sin conexión. Todo sigue funcionando en este dispositivo.</div>`}
    <div class="app">
      <aside class="side">
        <a class="brand" href="#/">${brandMark(30)}<div><b>Music Atril</b><small>Alabanza</small></div></a>
        <button class="btn church-switch" id="church-btn">
          <span class="row" style="min-width:0">${ic('church', 16)}<span class="ellipsis">${ctx.church.name}</span></span>${ic('arrow-up-down', 14)}
        </button>
        <nav class="nav">
          ${items.map((n) => html`<a href="#${n.path}" class="${active(n) ? 'on' : ''}">${ic(n.icon)}${n.label}</a>`)}
        </nav>
        <div class="side-foot">
          <a class="me" href="#/ajustes/perfil">${avatar(user)}<div class="grow"><div class="ellipsis" style="font-weight:600;font-size:14px">${user.name}</div><div class="faint small ellipsis">${user.email}</div></div></a>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <div class="grow row" style="gap:8px">
            <span class="crumb ellipsis">${ctx.church.name}</span><span class="faint">/</span><b class="ellipsis">${title}</b>
          </div>
          <button class="btn icon ghost bell" id="bell" aria-label="Notificaciones">${ic('bell')}${unread ? html`<span class="dot"></span>` : ''}</button>
        </header>
        <div id="view" class="page"></div>
      </div>
      <nav class="tabbar">
        ${items.map((n) => html`<a href="#${n.path}" class="${active(n) ? 'on' : ''}">${ic(n.icon, 22)}<span>${n.short || (n.label === 'Configuración' ? 'Ajustes' : n.label)}</span></a>`)}
      </nav>
    </div>`
  );
  $('#church-btn').onclick = (e) => churchMenu(e.currentTarget);
  $('#bell').onclick = (e) => notificationsPanel(e.currentTarget, notes);
  return true;
}

function popover(anchor, content) {
  $$('.popover').forEach((p) => p.remove());
  const p = document.createElement('div');
  p.className = 'popover';
  p.innerHTML = content.__raw;
  document.body.append(p);
  const r = anchor.getBoundingClientRect();
  const w = Math.max(260, p.offsetWidth);
  p.style.top = `${r.bottom + 6 + scrollY}px`;
  p.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  const close = (e) => {
    if (!p.contains(e.target) || e.target.closest('a,button')) {
      setTimeout(() => p.remove());
      document.removeEventListener('click', close, true);
    }
  };
  setTimeout(() => document.addEventListener('click', close, true));
  return p;
}

async function churchMenu(anchor) {
  const list = await tenancy.myChurches(app.user.id);
  const p = popover(
    anchor,
    html`${list.map(
      ({ church }) => html`<button data-id="${church.id}">${ic(church.id === app.ctx.church.id ? 'check' : 'church', 16)}<span class="ellipsis">${church.name}</span></button>`
    )}
    <div style="border-top:1px solid var(--line);margin:6px 0"></div>
    <a href="#/ajustes/iglesias">${ic('plus', 16)}Crear o unirse a otra iglesia</a>`
  );
  $$('button[data-id]', p).forEach((b) => (b.onclick = () => tenancy.switchChurch(b.dataset.id)));
}

function notificationsPanel(anchor, notes) {
  const p = popover(
    anchor,
    html`<div style="padding:8px 10px" class="row"><b class="grow">Notificaciones</b>${notes.some((n) => !n.read) ? html`<button class="btn sm ghost" id="mark-read" style="width:auto">Marcar leídas</button>` : ''}</div>
    <div style="max-height:360px;overflow:auto">
    ${notes.length
      ? notes.slice(0, 30).map((n) => html`<a href="${n.link || '#/'}" style="${n.read ? 'opacity:.6' : ''}"><span class="grow small">${n.text}</span></a>`)
      : html`<div class="empty small">No tienes notificaciones.</div>`}
    </div>`
  );
  p.style.width = '340px';
  const r = anchor.getBoundingClientRect();
  p.style.left = `${Math.max(8, r.right - 340)}px`;
  const b = $('#mark-read', p);
  if (b) b.onclick = () => activity.markAllRead(app.user.id);
}

// Re-render cuando cambian datos relevantes.
let pending = null;
const rerender = () => {
  clearTimeout(pending);
  pending = setTimeout(render, 30);
};
['auth', 'churches'].forEach((t) => on(t, () => !app.hold && rerender()));
// Las notificaciones solo actualizan la campana: no se redibuja la vista (no se pierden formularios).
on('notifications', async () => {
  const bell = $('#bell');
  if (!bell || !app.user || !app.ctx) return;
  const notes = await activity.forUser(app.user.id, app.ctx.church.id);
  const dot = bell.querySelector('.dot');
  const unread = notes.some((n) => !n.read);
  if (unread && !dot) bell.insertAdjacentHTML('beforeend', '<span class="dot"></span>');
  if (!unread && dot) dot.remove();
  bell.onclick = (e) => notificationsPanel(e.currentTarget, notes);
});
on('profile', (u) => {
  app.user = u;
  applyTheme(u.prefs?.theme);
});
addEventListener('hashchange', render);
addEventListener('online', render);
addEventListener('offline', render);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

render();
export { esc };
