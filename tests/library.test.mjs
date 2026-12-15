import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, churchWithAdmin, memberWithRole } from './helpers.mjs';
import * as lib from '../js/library/songs.js';
import * as activity from '../js/core/activity.js';

beforeEach(fresh);

const song = (o = {}) => ({ title: 'Cuán grande es Él', author: 'Carl Boberg', originalKey: 'D', bpm: 72, timeSig: '3/4', category: 'Adoración', tags: 'Himno, clásico', ...o });

test('crear canción con arreglo original', async () => {
  const ctx = await churchWithAdmin();
  const s = await lib.createSong(ctx, song());
  assert.equal(s.version, 1);
  assert.deepEqual(s.tags, ['himno', 'clásico']);
  const { arrangements } = await lib.getSong(ctx, s.id);
  assert.equal(arrangements.length, 1);
  assert.equal(arrangements[0].key, 'D');
});

test('valida tonalidad, BPM, compás y duración', async () => {
  const ctx = await churchWithAdmin();
  await assert.rejects(lib.createSong(ctx, song({ originalKey: 'H' })), /Tonalidad/);
  await assert.rejects(lib.createSong(ctx, song({ bpm: 900 })), /BPM/);
  await assert.rejects(lib.createSong(ctx, song({ timeSig: '4/5' })), /Compás/);
  await assert.rejects(lib.createSong(ctx, song({ title: '  ' })), /nombre/);
  const s = await lib.createSong(ctx, song({ originalKey: 'f#min', durationSec: '4:35' }));
  assert.equal(s.originalKey, 'F#m');
  assert.equal(s.durationSec, 275);
});

test('arreglos independientes sin duplicar la canción', async () => {
  const ctx = await churchWithAdmin();
  const s = await lib.createSong(ctx, song());
  const a = await lib.createArrangement(ctx, s.id, { name: 'Acústica', key: 'E', bpm: 68, structure: ['Intro', 'Verso', 'Coro'] });
  assert.equal(a.timeSig, '3/4', 'hereda el compás');
  const all = await lib.listSongs(ctx);
  assert.equal(all.length, 1);
  assert.equal(all[0].arrangementCount, 2);
  const byKey = await lib.listSongs(ctx, { key: 'E' });
  assert.equal(byKey.length, 1, 'busca también por tonalidad de arreglos');
  const { arrangements } = await lib.getSong(ctx, s.id);
  await lib.deleteArrangement(ctx, arrangements.find((x) => x.name === 'Original').id);
  await assert.rejects(lib.deleteArrangement(ctx, a.id), /al menos un arreglo/);
});

test('buscador con filtros y sin acentos', async () => {
  const ctx = await churchWithAdmin();
  await lib.createSong(ctx, song());
  await lib.createSong(ctx, song({ title: 'Way Maker', author: 'Sinach', originalKey: 'E', bpm: 68, timeSig: '4/4', category: 'Alabanza', tags: 'moderno' }));
  await lib.createSong(ctx, song({ title: 'Grande y fuerte', author: 'Miel San Marcos', originalKey: 'G', bpm: 128, timeSig: '4/4', category: 'Alabanza', tags: 'rápida' }));
  assert.equal((await lib.listSongs(ctx, { q: 'cuan grande' })).length, 1);
  assert.equal((await lib.listSongs(ctx, { q: 'grande' })).length, 2);
  assert.equal((await lib.listSongs(ctx, { q: 'sinach' }))[0].title, 'Way Maker');
  assert.equal((await lib.listSongs(ctx, { bpmMin: 70, bpmMax: 130 })).length, 2);
  assert.equal((await lib.listSongs(ctx, { category: 'Alabanza' })).length, 2);
  assert.equal((await lib.listSongs(ctx, { tags: ['himno'] })).length, 1);
  assert.equal((await lib.listSongs(ctx, { sort: 'bpm' }))[0].title, 'Way Maker');
  assert.deepEqual((await lib.allTags(ctx)).sort(), ['clásico', 'himno', 'moderno', 'rápida']);
});

test('control de versiones detecta conflictos', async () => {
  const ctx = await churchWithAdmin();
  const s = await lib.createSong(ctx, song());
  await lib.updateSong(ctx, s.id, { bpm: 74 }, 1);
  await assert.rejects(lib.updateSong(ctx, s.id, { bpm: 76 }, 1), (e) => e.name === 'ConflictError' && e.current.bpm === 74);
});

test('permisos: músico solo lee; director edita; solo admin/director borra', async () => {
  const admin = await churchWithAdmin();
  const musico = await memberWithRole(admin, 'musico');
  const lider = await memberWithRole(admin, 'lider');
  const s = await lib.createSong(admin, song());
  assert.equal((await lib.listSongs(musico)).length, 1);
  await assert.rejects(lib.createSong(musico, song()), /permiso/);
  await assert.rejects(lib.updateSong(musico, s.id, { bpm: 80 }), /permiso/);
  await lib.updateSong(lider, s.id, { bpm: 80 });
  await assert.rejects(lib.deleteSong(lider, s.id), /permiso/);
  await lib.deleteSong(admin, s.id);
  assert.equal((await lib.listSongs(admin)).length, 0);
});

test('aislamiento entre iglesias', async () => {
  const a = await churchWithAdmin();
  const b = await churchWithAdmin();
  const s = await lib.createSong(a, song());
  assert.equal((await lib.listSongs(b)).length, 0);
  await assert.rejects(lib.getSong(b, s.id), /no encontrada/);
  await assert.rejects(lib.updateSong(b, s.id, { bpm: 90 }), /no encontrada/);
  await assert.rejects(lib.deleteSong(b, s.id), /no encontrada/);
});

test('notifica a los integrantes cuando cambia la tonalidad', async () => {
  const admin = await churchWithAdmin();
  const vocal = await memberWithRole(admin, 'vocalista');
  const s = await lib.createSong(admin, song());
  await lib.updateSong(admin, s.id, { originalKey: 'Eb' });
  const n = await activity.forUser(vocal.user.id);
  assert.ok(n.some((x) => /tonalidad .* Eb/.test(x.text)), 'aviso de cambio de tono');
  assert.equal(n.length, 2);
  assert.equal((await activity.forUser(admin.user.id)).length, 0, 'no se notifica al autor');
});

test('archivos: valida firma real y los guarda por canción/arreglo', async () => {
  const ctx = await churchWithAdmin();
  const s = await lib.createSong(ctx, song());
  const pdf = new File([new TextEncoder().encode('%PDF-1.7\n...')], 'Cifrado.pdf', { type: 'application/pdf' });
  const fake = new File([new TextEncoder().encode('hola')], 'falso.pdf', { type: 'application/pdf' });
  const exe = new File(['MZ'], 'virus.exe');
  const midi = new File([new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6])], 'tema.mid');
  const xml = new File(['<?xml version="1.0"?><score-partwise version="4.0"></score-partwise>'], 'partitura.musicxml');
  const wav = new File([new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt ')], 'pista.wav');
  const meta = await lib.addFile(ctx, s.id, pdf);
  assert.equal(meta.kind, 'pdf');
  assert.equal(meta.blob, undefined);
  await assert.rejects(lib.addFile(ctx, s.id, fake), /no corresponde/);
  await assert.rejects(lib.addFile(ctx, s.id, exe), /no permitido/);
  assert.equal((await lib.addFile(ctx, s.id, midi)).kind, 'midi');
  assert.equal((await lib.addFile(ctx, s.id, xml)).kind, 'musicxml');
  const { arrangements } = await lib.getSong(ctx, s.id);
  assert.equal((await lib.addFile(ctx, s.id, wav, { arrangementId: arrangements[0].id })).kind, 'audio');
  const blob = await lib.getFileBlob(ctx, meta.id);
  assert.equal(await blob.text(), '%PDF-1.7\n...');
  assert.equal((await lib.getSong(ctx, s.id)).files.length, 4);
  assert.equal(await lib.storageUsage(ctx), pdf.size + midi.size + xml.size + wav.size);
});
