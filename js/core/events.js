// Bus de eventos mínimo para que las vistas se actualicen cuando cambian los datos.
const handlers = new Map();

export function on(type, fn) {
  if (!handlers.has(type)) handlers.set(type, new Set());
  handlers.get(type).add(fn);
  return () => handlers.get(type).delete(fn);
}

export function emit(type, detail) {
  for (const fn of handlers.get(type) || []) {
    try {
      fn(detail);
    } catch (e) {
      console.error(e);
    }
  }
}
