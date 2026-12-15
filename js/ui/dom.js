// Utilidades de interfaz: creación de nodos, escape, avisos y diálogos.
import { icon } from './icons.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Plantilla HTML segura: los valores interpolados se escapan salvo que sean raw(). */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) {
      const v = values[i];
      if (v == null || v === false) return;
      if (Array.isArray(v)) out += v.map((x) => (x && x.__raw != null ? x.__raw : esc(x))).join('');
      else out += v && v.__raw != null ? v.__raw : esc(v);
    }
  });
  return { __raw: out };
}
export const raw = (s) => ({ __raw: String(s) });
export const ic = (name, size) => raw(icon(name, size));

export function mount(el, tpl) {
  el.innerHTML = tpl.__raw ?? tpl;
  return el;
}

export function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function avatar(user, cls = '') {
  return user?.photo
    ? html`<span class="avatar ${cls}"><img src="${user.photo}" alt=""></span>`
    : html`<span class="avatar ${cls}">${initials(user?.name)}</span>`;
}

export function toast(msg, kind = '') {
  let box = $('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    document.body.append(box);
  }
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 5000 : 2600);
}

export function showError(e) {
  console.error(e);
  toast(e?.message || String(e), 'error');
}

/**
 * Abre un diálogo. body es una plantilla html``; onSubmit recibe el <form> y
 * puede devolver false para mantenerlo abierto. Devuelve una promesa.
 */
export function modal({ title, body, submit = 'Guardar', cancel = 'Cancelar', danger = false, onOpen, onSubmit, wide = false }) {
  return new Promise((resolve) => {
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = html`
      <form class="modal" style="${wide ? 'max-width:760px' : ''}" novalidate>
        <div class="modal-head"><h2>${title}</h2><button type="button" class="btn icon ghost" data-close aria-label="Cerrar">${ic('x')}</button></div>
        <div class="modal-body">${body}</div>
        <div class="err" style="padding:0 20px"></div>
        <div class="modal-foot">
          ${cancel ? html`<button type="button" class="btn ghost" data-close>${cancel}</button>` : ''}
          ${submit ? html`<button class="btn ${danger ? 'danger' : 'primary'}">${submit}</button>` : ''}
        </div>
      </form>`.__raw;
    const form = scrim.firstElementChild;
    const close = (v) => {
      scrim.remove();
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = (e) => e.key === 'Escape' && close(null);
    document.addEventListener('keydown', onKey);
    scrim.addEventListener('mousedown', (e) => e.target === scrim && close(null));
    $$('[data-close]', form).forEach((b) => b.addEventListener('click', () => close(null)));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('.modal-foot .btn:last-child');
      btn.disabled = true;
      try {
        const r = onSubmit ? await onSubmit(form) : true;
        if (r !== false) close(r ?? true);
      } catch (err) {
        $('.err', form).textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    });
    document.body.append(scrim);
    onOpen?.(form);
    form.querySelector('input,select,textarea')?.focus();
  });
}

export function confirmDialog(title, text, submit = 'Eliminar') {
  return modal({ title, body: html`<p class="muted" style="margin:0">${text}</p>`, submit, danger: true });
}

export function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else o[el.name] = el.value;
  }
  return o;
}

export function fmtDate(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  return new Date(iso).toLocaleDateString('es', opts);
}

export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  if (s < 604800) return `hace ${Math.floor(s / 86400)} d`;
  return fmtDate(iso);
}

export function fmtDuration(sec) {
  if (sec == null) return '—';
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
