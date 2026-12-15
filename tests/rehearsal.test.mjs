import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, churchWithAdmin, memberWithRole } from './helpers.mjs';
import * as lib from '../js/library/songs.js';
import * as reh from '../js/rehearsal/setups.js';
import * as db from '../js/core/db.js';

beforeEach(fresh);

function wav(sec = 0.1) {
  const n = Math.round(8000 * sec);
  const b = new Uint8Array(44 + n * 2);
  const v = new DataView(b.buffer);
  const w = (o, s) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return b;
}
const file = (name) => new File([wav()], name, { type: 'audio/wav' });

test('ensayo: pistas del arreglo, secciones ordenadas y metrónomo sin inventar BPM', async () => {
  const ctx = await churchWithAdmin();
  const song = await lib.createSong(ctx, { title: 'Aguas de libertad', timeSig: '' });
  const { arrangements } = await lib.getSong(ctx, song.id);
  const arr2 = await lib.createArrangement(ctx, song.id, { name: 'Acústica', bpm: 70 });
  await lib.addFile(ctx, song.id, file('02 Bajo.wav'), { arrangementId: arrangements[0].id });
  await lib.addFile(ctx, song.id, file('01 Batería.wav'));
  await lib.addFile(ctx, song.id, file('Guía acústica.wav'), { arrangementId: arr2.id });

  let r = await reh.getSetup(ctx, song.id, arrangements[0].id);
  assert.deepEqual(r.files.map((f) => f.name), ['01 Batería.wav', '02 Bajo.wav']);
  assert.equal(r.setup.click.bpm, null, 'sin BPM en la canción no se pone uno');
  assert.equal(r.setup.sections.length, 0);
  r = await reh.getSetup(ctx, song.id, arr2.id);
  assert.deepEqual(r.files.map((f) => f.name), ['01 Batería.wav', 'Guía acústica.wav']);
  assert.equal(r.setup.click.bpm, 70);

  const s = await reh.saveSetup(ctx, arr2.id, {
    sections: [{ start: 30, label: 'Coro' }, { start: 0, label: 'Intro' }, { start: 30.1, label: 'Coro 1' }, { start: -1, label: 'x' }, { start: 5, label: '' }],
    click: { bpm: 72, offset: 1.25, countIn: 1 },
  });
  assert.deepEqual(s.sections, [{ start: 0, label: 'Intro' }, { start: 30.1, label: 'Coro 1' }]);
  assert.deepEqual(s.click, { bpm: 72, offset: 1.25, countIn: 1 });
  await assert.rejects(reh.saveSetup(ctx, arr2.id, { click: { bpm: 500 } }), /BPM/);
  await assert.rejects(reh.saveSetup(ctx, arr2.id, { sections: [] }, 0), /cambió/);
  assert.equal((await reh.getSetup(ctx, song.id, arr2.id)).setup.version, 1);

  // borrar el arreglo borra su ensayo
  await lib.deleteArrangement(ctx, arr2.id);
  assert.equal(await db.get('rehearsals', arr2.id), undefined);
});

test('ensayo: el músico ensaya pero no cambia las secciones; otra iglesia no ve nada', async () => {
  const ctx = await churchWithAdmin();
  const song = await lib.createSong(ctx, { title: 'Canción' });
  const { arrangements } = await lib.getSong(ctx, song.id);
  const musico = await memberWithRole(ctx, 'musico');
  const r = await reh.getSetup(musico, song.id, arrangements[0].id);
  assert.equal(r.arrangement.id, arrangements[0].id);
  await assert.rejects(reh.saveSetup(musico, arrangements[0].id, { sections: [{ start: 0, label: 'Intro' }] }), /permiso|acceso/i);
  const other = await churchWithAdmin();
  await assert.rejects(reh.getSetup(other, song.id), /no encontrada/);
  await assert.rejects(reh.saveSetup(other, arrangements[0].id, {}), /no encontrado/);
});

test('borrar un archivo borra su onda guardada', async () => {
  const ctx = await churchWithAdmin();
  const song = await lib.createSong(ctx, { title: 'Canción' });
  const f = await lib.addFile(ctx, song.id, file('pista.wav'));
  await reh.savePeaks(f.id, new Uint8Array([1, 2, 3]), 0.1);
  assert.deepEqual([...(await reh.getPeaks(f.id))], [1, 2, 3]);
  await lib.deleteFile(ctx, f.id);
  assert.equal(await reh.getPeaks(f.id), null);
});

test('ayudas: sección actual, tramo, solo/silencio, compás, tocar el tempo, picos', () => {
  const secs = [{ start: 0, label: 'Intro' }, { start: 10, label: 'Verso' }, { start: 25, label: 'Coro' }];
  assert.equal(reh.sectionAt(secs, 12), 1);
  assert.equal(reh.sectionAt([{ start: 3, label: 'A' }], 1), -1);
  assert.deepEqual(reh.sectionRange(secs, 2, 60), { start: 25, end: 60 });
  assert.deepEqual(reh.sectionRange(secs, 0, 60), { start: 0, end: 10 });

  const tracks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(reh.effectiveGains(tracks, {}), { a: 1, b: 1, c: 1 });
  assert.deepEqual(reh.effectiveGains(tracks, { a: { mute: true }, b: { vol: 0.5 } }), { a: 0, b: 0.25, c: 1 });
  assert.deepEqual(reh.effectiveGains(tracks, { b: { solo: true }, c: { solo: true, mute: true } }), { a: 0, b: 1, c: 0 });

  assert.equal(reh.beatsPerBar('6/8'), 6);
  assert.equal(reh.beatsPerBar(''), 4);
  assert.equal(reh.tapTempo([0, 0.5, 1.0, 1.5]), 120);
  assert.equal(reh.tapTempo([0, 0.5]), null, 'con dos toques no alcanza');
  assert.equal(reh.tapTempo([0, 0.5, 1.4, 1.5]), null, 'toques disparejos no dan un BPM');

  assert.equal(reh.sectionColor('Pre-Coro'), reh.SECTION_COLORS['pre-coro']);
  assert.equal(reh.sectionColor('CORO 2'), reh.SECTION_COLORS.coro);
  assert.equal(reh.sectionColor('Verso 1'), reh.SECTION_COLORS.verso);

  const ch = new Float32Array(1000);
  ch[150] = -0.5;
  ch[900] = 1;
  const p = reh.computePeaks([ch], 1000, 0.1);
  assert.equal(p.length, 10);
  assert.equal(p[1], 128);
  assert.equal(p[9], 255);
  assert.equal(p[0], 0);
});
