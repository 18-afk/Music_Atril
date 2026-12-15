// Equipo: integrantes, roles, instrumentos e invitaciones.
import * as tenancy from '../core/tenancy.js';
import { ROLES, can, LEVEL } from '../core/permissions.js';
import { html, ic, mount, $, $$, modal, confirmDialog, formData, toast, showError, avatar, fmtDate } from '../ui/dom.js';
import { INSTRUMENTS } from './settings.js';

export async function teamView(el, _p, { ctx }) {
  const members = await tenancy.listMembers(ctx);
  const canInvite = can(ctx.membership, ctx.church, 'teams', LEVEL.edit);
  const canManage = can(ctx.membership, ctx.church, 'teams', LEVEL.manage);
  const invites = canInvite ? await tenancy.listInvites(ctx) : [];

  mount(
    el,
    html`
    <div class="page-head">
      <div><h1>Equipo</h1><p>${members.length} integrante${members.length === 1 ? '' : 's'} en ${ctx.church.name}</p></div>
      ${canInvite ? html`<button class="btn primary" id="invite">${ic('user-plus', 16)}Invitar</button>` : ''}
    </div>
    <section class="card" style="margin-bottom:18px">
      <ul class="list">${members.map(
        ({ membership: m, user: u }) => html`<li>
          ${avatar(u)}
          <div class="grow"><div style="font-weight:600">${u.name}${u.id === ctx.user.id ? html` <span class="faint small">(tú)</span>` : ''}</div>
            <div class="faint small ellipsis">${u.email}${m.instruments?.length ? ` · ${m.instruments.join(', ')}` : ''}</div></div>
          <div class="row wrap hide-sm" style="gap:6px;justify-content:flex-end">${m.roles.map((r) => html`<span class="tag" style="${r === 'admin' ? 'color:var(--gold);border-color:rgba(201,169,97,.35)' : ''}">${ROLES[r].name}</span>`)}</div>
          ${canManage || u.id === ctx.user.id ? html`<button class="btn icon ghost sm" data-m="${m.id}" aria-label="Editar integrante">${ic('ellipsis', 18)}</button>` : ''}
        </li>`
      )}</ul>
    </section>
    ${canInvite
      ? html`<section class="card">
        <div class="card-head"><h2>Invitaciones activas</h2></div>
        ${invites.length
          ? html`<ul class="list">${invites.map(
              (i) => html`<li><span class="key-badge" style="min-width:110px;letter-spacing:.08em">${i.code}</span>
                <div class="grow small"><b>${ROLES[i.role].name}</b><div class="faint">${i.usesLeft} uso${i.usesLeft === 1 ? '' : 's'} · vence ${fmtDate(i.expiresAt)}</div></div>
                <button class="btn icon ghost sm" data-copy="${i.code}" aria-label="Copiar">${ic('copy', 16)}</button>
                <button class="btn icon ghost sm danger" data-revoke="${i.code}" aria-label="Revocar">${ic('x', 16)}</button></li>`
            )}</ul>`
          : html`<div class="empty small">No hay invitaciones activas.</div>`}
        <p class="faint small" style="padding:0 20px 16px;margin:0">La persona crea su cuenta y escribe el código en «Unirme con un código». Sin servidor conectado, las cuentas viven en este dispositivo: sirve para un iPad compartido del equipo. Para que cada músico entre desde su propio teléfono hay que conectar Supabase (ver documentación).</p>
      </section>`
      : ''}`
  );

  const inv = $('#invite', el);
  if (inv)
    inv.onclick = async () => {
      const mine = ctx.membership.roles.includes('admin');
      const created = await modal({
        title: 'Nueva invitación',
        submit: 'Crear código',
        body: html`<div class="stack">
          <label class="field"><span>Rol</span><select class="input" name="role">${Object.entries(ROLES)
            .filter(([k]) => mine || k !== 'admin')
            .map(([k, r]) => html`<option value="${k}" ${k === 'musico' ? 'selected' : ''}>${r.name} — ${r.desc}</option>`)}</select></label>
          <div class="grid-2">
            <label class="field"><span>Usos</span><input class="input" name="uses" type="number" min="1" max="500" value="10"></label>
            <label class="field"><span>Vence en (días)</span><input class="input" name="days" type="number" min="1" max="90" value="14"></label>
          </div></div>`,
        onSubmit: (f) => tenancy.createInvite(ctx, formData(f)),
      });
      if (created) {
        toast(`Código ${created.code} creado`);
        teamView(el, _p, { ctx });
      }
    };
  $$('[data-copy]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        await navigator.clipboard.writeText(b.dataset.copy);
        toast('Código copiado');
      })
  );
  $$('[data-revoke]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        await tenancy.revokeInvite(ctx, b.dataset.revoke);
        teamView(el, _p, { ctx });
      })
  );
  $$('[data-m]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        const { membership: m, user: u } = members.find((x) => x.membership.id === b.dataset.m);
        const self = u.id === ctx.user.id;
        const isAdmin = ctx.membership.roles.includes('admin');
        const r = await modal({
          title: u.name,
          submit: 'Guardar',
          body: html`<div class="stack">
            ${canManage
              ? html`<div class="field"><span>Roles</span><div class="grid-2" style="gap:8px">${Object.entries(ROLES).map(
                  ([k, r]) => html`<label class="check"><input type="checkbox" name="role_${k}" ${m.roles.includes(k) ? 'checked' : ''} ${k === 'admin' && !isAdmin ? 'disabled' : ''}>${r.name}</label>`
                )}</div></div>`
              : ''}
            <div class="field"><span>Instrumentos en esta iglesia</span><div class="grid-2" style="gap:8px">${INSTRUMENTS.map(
              (i) => html`<label class="check"><input type="checkbox" name="ins_${i}" ${m.instruments?.includes(i) ? 'checked' : ''}>${i}</label>`
            )}</div></div>
            <button type="button" class="btn danger sm" id="rm" style="align-self:flex-start">${ic('log-out', 14)}${self ? 'Salir de esta iglesia' : 'Quitar del equipo'}</button>
          </div>`,
          onOpen: (f) => {
            $('#rm', f).onclick = async () => {
              f.closest('.scrim').remove();
              if (!(await confirmDialog(self ? 'Salir de la iglesia' : 'Quitar integrante', self ? `Dejarás de ver el contenido de ${ctx.church.name}.` : `${u.name} dejará de tener acceso.`, self ? 'Salir' : 'Quitar'))) return;
              try {
                await tenancy.removeMember(ctx, m.id);
                toast('Listo');
                if (!self) teamView(el, _p, { ctx });
              } catch (e) {
                showError(e);
              }
            };
          },
          onSubmit: async (f) => {
            const d = formData(f);
            const patch = { instruments: INSTRUMENTS.filter((i) => d[`ins_${i}`]) };
            if (canManage) patch.roles = Object.keys(ROLES).filter((k) => d[`role_${k}`]);
            return tenancy.updateMember(ctx, m.id, patch);
          },
        });
        if (r) teamView(el, _p, { ctx });
      })
  );
}
