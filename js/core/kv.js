// Almacenamiento clave-valor seguro. Safari lanza «SecurityError: The operation is
// insecure» con solo leer window.localStorage cuando el almacenamiento está bloqueado
// (por ejemplo, «Bloquear todas las cookies»). Aquí nunca se lanza: si no hay
// almacenamiento se usa memoria y storageBlocked() lo informa.

const mem = new Map();
let blocked = null;

function ls() {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    if (blocked === null) {
      s.setItem('ma.probe', '1');
      s.removeItem('ma.probe');
      blocked = false;
    }
    return s;
  } catch {
    blocked = true;
    return null;
  }
}

export const kv = {
  get(k) {
    const s = ls();
    try {
      return s ? s.getItem(k) : mem.get(k) ?? null;
    } catch {
      return mem.get(k) ?? null;
    }
  },
  set(k, v) {
    const s = ls();
    try {
      if (s) return s.setItem(k, v);
    } catch {}
    mem.set(k, String(v));
  },
  del(k) {
    const s = ls();
    try {
      if (s) s.removeItem(k);
    } catch {}
    mem.delete(k);
  },
};

export function storageBlocked() {
  ls();
  return blocked === true;
}
