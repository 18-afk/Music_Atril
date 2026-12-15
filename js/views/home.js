// Inicio: resumen real de la iglesia activa.
import * as db from '../core/db.js';
import * as activity from '../core/activity.js';
import { listSongs, storageUsage } from '../library/songs.js';
import { formatBytes } from '../library/files.js';
import { can, LEVEL, ROLES } from '../core/permissions.js';
import { html, ic, mount, avatar, timeAgo } from '../ui/dom.js';

const VERB = {
  create: 'creó', update: 'modificó', delete: 'eliminó', upload: 'subió', join: 'se unió', remove: 'quitó a',
};
const NOUN = {
  song: 'la canción', arrangement: 'el arreglo', file: 'el archivo', church: 'la iglesia', invite: 'una invitación para', member: '',
};

export function describe(a) {
  if (a.action === 'join') return html`<b>${a.userName}</b> se unió al equipo`;
  return html`<b>${a.userName}</b> ${VERB[a.action] || a.action} ${NOUN[a.entity] ?? ''} <span style="color:var(--text)">${a.label}</span>`;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}

export async function homeView(el, _p, { user, ctx }) {
  const canLib = can(ctx.membership, ctx.church, 'library', LEVEL.view);
  const canEdit = can(ctx.membership, ctx.church, 'library', LEVEL.edit);
  const songs = canLib ? await listSongs(ctx, { sort: 'recent' }) : [];
  const arrCount = songs.reduce((n, s) => n + s.arrangementCount, 0);
  const members = (await db.byIndex('memberships', 'churchId', ctx.church.id)).filter((m) => m.status === 'active');
  const used = canLib ? await storageUsage(ctx) : 0;
  const feed = await activity.recent(ctx.church.id, 12);
  const roles = ctx.membership.roles.map((r) => ROLES[r].name).join(' · ');

  mount(
    el,
    html`
    <div class="page-head">
      <div><h1>${greeting()}, ${user.name.split(' ')[0]}</h1><p>${roles}${ctx.church.city ? ` · ${ctx.church.city}` : ''}</p></div>
      ${canEdit ? html`<div class="row"><a class="btn" href="#/importar">${ic('scan-text', 16)}Importar</a><a class="btn primary" href="#/cancion/nueva">${ic('plus', 16)}Nueva canción</a></div>` : ''}
    </div>

    <div class="stats">
      <div class="card stat"><div class="l">Canciones</div><div class="v">${songs.length}</div></div>
      <div class="card stat"><div class="l">Arreglos</div><div class="v">${arrCount}</div></div>
      <div class="card stat"><div class="l">Integrantes</div><div class="v">${members.length}</div></div>
      <div class="card stat"><div class="l">Archivos</div><div class="v" style="font-size:20px;padding-top:5px">${formatBytes(used)}</div></div>
    </div>

    <div class="dash">
      <section class="card">
        <div class="card-head"><h2>Canciones recientes</h2>${canLib ? html`<a class="small muted" href="#/biblioteca">Ver biblioteca</a>` : ''}</div>
        ${songs.length
          ? html`<ul class="list">${songs.slice(0, 7).map(
              (s) => html`<li><a class="li-link" href="#/cancion/${s.id}">
                <span class="key-badge">${s.originalKey || '—'}</span>
                <span class="grow"><div class="ellipsis" style="font-weight:600">${s.title}</div><div class="faint small ellipsis">${s.author || s.artist || 'Sin autor'}</div></span>
                <span class="num hide-sm">${s.bpm ? `${s.bpm} BPM` : ''}</span>
                <span class="faint small">${timeAgo(s.updatedAt)}</span></a></li>`
            )}</ul>`
          : html`<div class="empty">${ic('music', 28)}${canEdit ? 'Aún no hay canciones. Agrega la primera.' : 'Aún no hay canciones en la biblioteca.'}</div>`}
      </section>

      <section class="card">
        <div class="card-head"><h2>Actividad del equipo</h2></div>
        ${feed.length
          ? html`<ul class="list">${feed.map((a) => html`<li style="align-items:flex-start">
              ${avatar({ name: a.userName })}
              <div class="grow small" style="color:var(--text-2)">${describe(a)}<div class="faint" style="font-size:12px">${timeAgo(a.at)}</div></div></li>`)}</ul>`
          : html`<div class="empty">Sin actividad todavía.</div>`}
      </section>
    </div>`
  );
}
