import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, churchWithAdmin, memberWithRole } from './helpers.mjs';
import * as lib from '../js/library/songs.js';
import * as docs from '../js/stand/docs.js';
import * as annotations from '../js/stand/annotations.js';
import * as ink from '../js/stand/ink.js';
import * as db from '../js/core/db.js';

beforeEach(fresh);

const pdf = (name = 'Partitura.pdf') => new File([new TextEncoder().encode('%PDF-1.7\n%test\n')], name, { type: 'application/pdf' });
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], 'foto.png');

async function setup() {
  const admin = await churchWithAdmin();
  const song = await lib.createSong(admin, { title: 'Way Maker', originalKey: 'E' });
  const file = await lib.addFile(admin, song.id, pdf());
  return { admin, song, file };
}

// ---------- Tinta (funciones puras) ----------

test('trazos: simplifica, redondea y calcula caja', () => {
  const pts = [[0.1, 0.1, 0.5], [0.1001, 0.1001, 0.5], [0.2, 0.2, 0.7], [0.3, 0.25, 0.4]];
  const s = ink.makeStroke('pen', pts, { color: '#e5484d', width: ink.WIDTHS.medium });
  assert.equal(s.type, 'pen');
  assert.equal(s.points.length, 3, 'quita puntos casi repetidos');
  const b = ink.bbox(s);
  assert.ok(b.x0 < 0.1 && b.x1 > 0.3 && b.y1 > 0.25);
  const h = ink.makeStroke('highlighter', pts, { color: '#ffe14d', width: 1 });
  assert.equal(h.width, ink.HIGHLIGHT_WIDTH);
});

test('borrador quita solo lo que toca', () => {
  const a = ink.makeStroke('pen', [[0.1, 0.1], [0.3, 0.1]], { color: '#000000', width: 0.003 });
  const b = ink.makeStroke('pen', [[0.1, 0.5], [0.3, 0.5]], { color: '#000000', width: 0.003 });
  const t = ink.makeText(0.6, 0.6, 'Ritardando', { color: '#e5484d', size: 0.03 });
  const left = ink.erase([a, b, t], [[0.2, 0.105]], 0.01);
  assert.deepEqual(left.map((x) => x.id), [b.id, t.id]);
  assert.deepEqual(ink.erase([a, b, t], [[0.61, 0.61]], 0.01).map((x) => x.id), [a.id, b.id]);
});

test('selección por rectángulo, mover y recolorear', () => {
  const a = ink.makeStroke('pen', [[0.1, 0.1], [0.2, 0.2]], { color: '#000000', width: 0.003 });
  const b = ink.makeStroke('pen', [[0.7, 0.7], [0.8, 0.8]], { color: '#000000', width: 0.003 });
  const ids = ink.selectInRect([a, b], { x0: 0.3, y0: 0.3, x1: 0.05, y1: 0.05 });
  assert.deepEqual(ids, [a.id]);
  const moved = ink.moveItems([a, b], ids, 0.1, 0);
  assert.equal(moved[0].points[0][0], 0.2);
  assert.equal(moved[1], b, 'no toca lo no seleccionado');
  assert.equal(ink.recolor(moved, ids, '#2f6fdb')[0].color, '#2f6fdb');
});

test('historial deshacer/rehacer', () => {
  const h = new ink.History([]);
  h.apply([1]);
  h.apply([1, 2]);
  assert.deepEqual(h.undo(), [1]);
  assert.deepEqual(h.undo(), []);
  assert.equal(h.undo(), null);
  assert.deepEqual(h.redo(), [1]);
  h.apply([9]);
  assert.equal(h.canRedo, false, 'una acción nueva borra el rehacer');
});

// ---------- Documentos ----------

test('documento predeterminado de un PDF existe sin guardarse', async () => {
  const { admin, file } = await setup();
  const d = await docs.getDoc(admin, docs.defaultDocId(file.id), 3);
  assert.equal(d.stored, false);
  assert.deepEqual(d.pages.map((p) => p.page), [1, 2, 3]);
  const list = await docs.listDocs(admin);
  assert.equal(list.length, 1);
  assert.equal(list[0].songTitle, 'Way Maker');
});

test('organizar: mover, insertar pautada y quitar, sin tocar el archivo', async () => {
  const { admin, file } = await setup();
  const d = await docs.getDoc(admin, docs.defaultDocId(file.id), 3);
  let pages = docs.movePage(d.pages, 2, 0);
  pages = docs.insertBlank(pages, 1, 'staff');
  pages = docs.removePage(pages, 3);
  const saved = await docs.saveDoc(admin, d, { pages, name: 'Way Maker – piano' });
  assert.equal(saved.version, 1);
  assert.deepEqual(saved.pages.map((p) => p.src + (p.page || '')), ['pdf3', 'staff', 'pdf1']);
  const again = await docs.getDoc(admin, d.id);
  assert.equal(again.name, 'Way Maker – piano');
  assert.throws(() => docs.removePage([saved.pages[0]], 0), /al menos una página/);
  await assert.rejects(docs.saveDoc(admin, { ...again, version: 0 }, { pages }), /reorganizó/);
});

test('duplicar copia páginas y anotaciones propias y compartidas, no las de otros', async () => {
  const { admin, file } = await setup();
  const musico = await memberWithRole(admin, 'musico');
  const id = docs.defaultDocId(file.id);
  const stroke = ink.makeStroke('pen', [[0.1, 0.1], [0.2, 0.2]], { color: '#e5484d', width: 0.003 });
  await annotations.savePage(admin, id, 'p1', 'personal', [stroke]);
  await annotations.savePage(admin, id, 'p1', 'shared', [stroke]);
  await annotations.savePage(musico, id, 'p1', 'personal', [stroke]);
  const d = await docs.getDoc(admin, id, 2);
  const copy = await docs.duplicateDoc(admin, d, 'Copia director');
  assert.equal(copy.pages.length, 2);
  const a = await annotations.loadForDoc(admin, copy.id);
  assert.equal(a.personal.p1.length, 1);
  assert.equal(a.shared.p1.length, 1);
  const m = await annotations.loadForDoc(musico, copy.id);
  assert.equal(m.personal.p1, undefined, 'las personales del músico no se copian al documento del director');
  assert.equal((await db.getAll('files')).length, 1, 'no duplica el archivo');
});

test('permisos: músico ve y anota lo suyo, pero no organiza ni escribe en compartidas', async () => {
  const { admin, file } = await setup();
  const musico = await memberWithRole(admin, 'musico');
  const id = docs.defaultDocId(file.id);
  const d = await docs.getDoc(musico, id, 2);
  await assert.rejects(docs.saveDoc(musico, d, { pages: d.pages.slice(0, 1) }), /permiso/);
  await assert.rejects(docs.duplicateDoc(musico, d), /permiso/);
  const t = ink.makeText(0.1, 0.1, 'respira', { color: '#2f6fdb', size: 0.02 });
  await annotations.savePage(musico, id, 'p1', 'personal', [t]);
  await assert.rejects(annotations.savePage(musico, id, 'p1', 'shared', [t]), /permiso/);
  const shared = ink.makeText(0.1, 0.3, 'Coro x2', { color: '#e5484d', size: 0.03 });
  await annotations.savePage(admin, id, 'p1', 'shared', [shared]);
  const seen = await annotations.loadForDoc(musico, id);
  assert.equal(seen.personal.p1[0].text, 'respira');
  assert.equal(seen.shared.p1[0].text, 'Coro x2');
  const adminSees = await annotations.loadForDoc(admin, id);
  assert.equal(adminSees.personal.p1, undefined, 'las personales son privadas');
});

test('proyección no tiene acceso al atril', async () => {
  const { admin, file } = await setup();
  const proy = await memberWithRole(admin, 'proyeccion');
  await assert.rejects(docs.listDocs(proy), /permiso/);
  await assert.rejects(annotations.loadForDoc(proy, docs.defaultDocId(file.id)), /permiso/);
});

test('aislamiento: otra iglesia no abre ni anota documentos ajenos', async () => {
  const { file } = await setup();
  const other = await churchWithAdmin();
  const id = docs.defaultDocId(file.id);
  await assert.rejects(docs.getDoc(other, id, 1), /no encontrado/);
  await assert.rejects(annotations.savePage(other, id, 'p1', 'personal', []), /no encontrado/);
  assert.equal((await docs.listDocs(other)).length, 0);
});

test('valida anotaciones y borra la fila cuando queda vacía', async () => {
  const { admin, file } = await setup();
  const id = docs.defaultDocId(file.id);
  await assert.rejects(annotations.savePage(admin, id, 'p1', 'personal', [{ type: 'script', id: 'x' }]), /no válido/);
  const s = ink.makeStroke('pen', [[0.1, 0.1], [0.2, 0.2]], { color: 'javascript:alert(1)', width: 0.003 });
  await annotations.savePage(admin, id, 'p1', 'personal', [s]);
  const row = await db.get('annotations', annotations.rowId(id, 'p1', 'personal', admin.user.id));
  assert.equal(row.items[0].color, '#e5484d', 'color inválido se reemplaza');
  assert.equal(row.dirty, true, 'marcada para sincronizar');
  await annotations.savePage(admin, id, 'p1', 'personal', []);
  assert.equal(await db.get('annotations', row.id), undefined);
});

test('imagen como documento de una página', async () => {
  const { admin, song } = await setup();
  const img = await lib.addFile(admin, song.id, png());
  const d = await docs.getDoc(admin, docs.defaultDocId(img.id));
  assert.deepEqual(d.pages, [{ id: 'p1', src: 'image', fileId: img.id }]);
});

test('borrar el archivo elimina sus documentos y anotaciones', async () => {
  const { admin, file, song } = await setup();
  const id = docs.defaultDocId(file.id);
  const d = await docs.getDoc(admin, id, 2);
  await docs.saveDoc(admin, d, { pages: docs.insertBlank(d.pages, 0) });
  await docs.duplicateDoc(admin, await docs.getDoc(admin, id), 'Copia');
  await annotations.savePage(admin, id, 'p1', 'personal', [ink.makeText(0, 0, 'x', { color: '#000000', size: 0.02 })]);
  await lib.deleteFile(admin, file.id);
  assert.equal((await db.getAll('standDocs')).length, 0);
  assert.equal((await db.getAll('annotations')).length, 0);
  assert.equal((await docs.listDocs(admin)).length, 0);
  await lib.deleteSong(admin, song.id);
});
