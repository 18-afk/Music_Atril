// Roles, módulos y matriz de permisos.
// Niveles: 0 = sin acceso, 1 = ver, 2 = editar, 3 = administrar.
// Cada iglesia puede sobrescribir la matriz por defecto (church.permissions).
// Un integrante puede tener varios roles: su nivel es el máximo entre ellos.

export const LEVEL = { none: 0, view: 1, edit: 2, manage: 3 };
export const LEVEL_NAMES = ['Sin acceso', 'Ver', 'Editar', 'Administrar'];

export const ROLES = {
  admin: { name: 'Administrador', desc: 'Control completo de la iglesia.' },
  director: { name: 'Director musical', desc: 'Repertorios, canciones, arreglos, ensayos y presentaciones.' },
  lider: { name: 'Líder de alabanza', desc: 'Repertorio y coordinación de vocalistas y músicos.' },
  musico: { name: 'Músico', desc: 'Partituras, cifrados, pistas y ensayos asignados.' },
  vocalista: { name: 'Vocalista', desc: 'Letras, tonalidades, repertorios y material de práctica.' },
  audio: { name: 'Audio', desc: 'Pistas, producción y material técnico.' },
  proyeccion: { name: 'Proyección', desc: 'Letras y presentaciones.' },
  invitado: { name: 'Invitado', desc: 'Acceso limitado a materiales compartidos.' },
};

export const MODULES = {
  library: 'Biblioteca',
  stand: 'Music Stand',
  planning: 'Servicios',
  rehearsal: 'Ensayos',
  teams: 'Equipos',
  production: 'Producción',
  projection: 'Proyección',
  settings: 'Configuración de la iglesia',
};

const M = Object.keys(MODULES);
const row = (...levels) => Object.fromEntries(M.map((m, i) => [m, levels[i]]));

//                       library stand planning rehearsal teams production projection settings
export const DEFAULT_MATRIX = {
  admin:      row(3, 3, 3, 3, 3, 3, 3, 3),
  director:   row(3, 3, 3, 3, 2, 2, 2, 0),
  lider:      row(2, 2, 2, 2, 2, 1, 1, 0),
  musico:     row(1, 1, 1, 1, 1, 0, 0, 0),
  vocalista:  row(1, 1, 1, 1, 1, 0, 0, 0),
  audio:      row(1, 1, 1, 1, 1, 2, 1, 0),
  proyeccion: row(1, 0, 1, 0, 1, 0, 2, 0),
  invitado:   row(1, 1, 0, 0, 0, 0, 0, 0),
};

export function matrixFor(church) {
  const out = {};
  for (const r of Object.keys(ROLES)) {
    out[r] = { ...DEFAULT_MATRIX[r], ...(church?.permissions?.[r] || {}) };
  }
  // El administrador nunca puede perder el control de la configuración.
  out.admin.settings = LEVEL.manage;
  return out;
}

export function levelFor(membership, church, module) {
  if (!membership || membership.status !== 'active') return LEVEL.none;
  const mx = matrixFor(church);
  let lvl = LEVEL.none;
  for (const r of membership.roles || []) lvl = Math.max(lvl, mx[r]?.[module] ?? 0);
  return lvl;
}

export function can(membership, church, module, needed = LEVEL.view) {
  return levelFor(membership, church, module) >= needed;
}

export class PermissionError extends Error {
  constructor(module, needed) {
    super(`No tienes permiso para ${LEVEL_NAMES[needed].toLowerCase()} en ${MODULES[module] || module}.`);
    this.name = 'PermissionError';
    this.module = module;
  }
}

export function assertCan(ctx, module, needed) {
  if (!can(ctx.membership, ctx.church, module, needed)) throw new PermissionError(module, needed);
}

/** Valida una matriz enviada desde la pantalla de permisos. */
export function sanitizeMatrix(input) {
  const out = {};
  for (const r of Object.keys(ROLES)) {
    if (r === 'admin') continue;
    out[r] = {};
    for (const m of M) {
      const v = Number(input?.[r]?.[m]);
      out[r][m] = Number.isInteger(v) && v >= 0 && v <= 3 ? v : DEFAULT_MATRIX[r][m];
    }
  }
  return out;
}
