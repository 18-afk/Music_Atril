import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fresh, churchWithAdmin, memberWithRole } from './helpers.mjs';
import * as T from '../js/chords/theory.js';
import * as cp from '../js/chords/chordpro.js';
import * as charts from '../js/chords/charts.js';
import { chartHTML } from '../js/chords/render.js';
import { dbSuffix, pianoSVG } from '../js/chords/diagrams.js';
import * as lib from '../js/library/songs.js';
import * as activity from '../js/core/activity.js';

// ---------- Teoría ----------

test('lee mayores, menores, séptimas, sus, add, dim, aug, inversiones y extensiones', () => {
  for (const c of ['C', 'Am', 'G7', 'Cmaj7', 'Dsus2', 'Esus4', 'Cadd9', 'Bdim', 'Bdim7', 'Caug', 'C+', 'G/B', 'D/F#', 'Ebmaj9#11', 'F#m7b5', 'A7#9', 'Bb13', 'C6/9', 'Am(add9)', 'Cø7', 'E5', 'Bbm7/Ab']) {
    assert.ok(T.parseChord(c), `debería leer ${c}`);
  }
  for (const x of ['Hola', 'Verso', 'x2', 'H7', 'Cxyz', '']) assert.equal(T.parseChord(x), null, `no es acorde: ${x}`);
  const c = T.parseChord('C#m7b5/G');
  assert.deepEqual([c.root, c.suffix, c.bass], [1, 'm7b5', 7]);
});

test('acepta cifrado latino', () => {
  assert.equal(T.parseChord('Rem7').root, 2);
  assert.equal(T.parseChord('Sol/Si').bass, 11);
  assert.equal(T.parseChord('Fa#m').root, 6);
  assert.equal(T.parseChord('Sib').root, 10);
  assert.equal(T.parseChord('Faug').suffix, 'aug', 'Faug sigue siendo F aumentado');
});

test('transposición del ejemplo: D A Bm G → E B C#m A', () => {
  const semis = T.semitonesBetween('D', 'E');
  assert.deepEqual(['D', 'A', 'Bm', 'G'].map((c) => T.formatChord(c, { semis, key: 'E' })), ['E', 'B', 'C#m', 'A']);
});

test('respeta sostenidos o bemoles según la tonalidad o la preferencia', () => {
  const s = T.semitonesBetween('D', 'F');
  assert.deepEqual(['D', 'A', 'Bm', 'G'].map((c) => T.formatChord(c, { semis: s, key: 'F' })), ['F', 'C', 'Dm', 'Bb']);
  assert.equal(T.formatChord('A', { semis: 1, key: 'Eb' }), 'Bb');
  assert.equal(T.formatChord('A', { semis: 1, key: 'Eb', spelling: 'sharps' }), 'A#');
  assert.equal(T.formatChord('D/F#', { semis: 1, key: 'Eb' }), 'Eb/G');
  assert.equal(T.formatChord('Bbmaj7', {}), 'Bbmaj7', 'sin transponer conserva cómo lo escribió el autor');
  assert.equal(T.transposeKey('D', 1), 'Eb');
  assert.equal(T.transposeKey('G', -1), 'F#');
  assert.equal(T.transposeKey('Am', 1), 'Bbm');
});

test('cifrado latino y numérico', () => {
  assert.deepEqual(['D', 'A', 'Bm', 'G'].map((c) => T.formatChord(c, { key: 'D', notation: 'latin' })), ['Re', 'La', 'Sim', 'Sol']);
  assert.deepEqual(['D', 'A/C#', 'Bm7', 'G', 'C'].map((c) => T.formatChord(c, { key: 'D', notation: 'numbers' })), ['1', '5/7', '6m7', '4', 'b7']);
  assert.equal(T.formatChord('Am', { key: 'Am', notation: 'numbers' }), '6m', 'en menor se numera desde la relativa mayor');
});

test('notas de cada tipo de acorde', () => {
  const n = (c) => T.chordNotes(c).notes.sort((a, b) => a - b);
  assert.deepEqual(n('C'), [0, 4, 7]);
  assert.deepEqual(n('Cm7'), [0, 3, 7, 10]);
  assert.deepEqual(n('Cmaj7'), [0, 4, 7, 11]);
  assert.deepEqual(n('Csus4'), [0, 5, 7]);
  assert.deepEqual(n('Csus2'), [0, 2, 7]);
  assert.deepEqual(n('Cadd9'), [0, 2, 4, 7]);
  assert.deepEqual(n('Cdim'), [0, 3, 6]);
  assert.deepEqual(n('Cdim7'), [0, 3, 6, 9]);
  assert.deepEqual(n('Caug'), [0, 4, 8]);
  assert.deepEqual(n('Cm7b5'), [0, 3, 6, 10]);
  assert.deepEqual(n('C7#9'), [0, 3, 4, 7, 10]);
  assert.equal(T.chordNotes('G/B').bass, 11);
});

// ---------- Formato ----------

const SRC = `{key: D}
[Intro]
| D  A | Bm  G |  x2

[Verso 1]
[D]Señor mi Dios, al con[A]templar los cielos
El [Bm]firmamento y las es[G]trellas mil
{c: Subir intensidad}

Coro:
[D]Mi corazón entona la can[A/C#]ción
[Bm7]Cuán grande es [G]Él [Hold]
`;

test('lee secciones, letra, acordes, compases e indicaciones', () => {
  const m = cp.parse(SRC);
  assert.equal(m.meta.key, 'D');
  assert.deepEqual(m.sections.map((s) => [s.type, s.label]), [['intro', 'Intro'], ['verse', 'Verso 1'], ['chorus', 'Coro']]);
  assert.equal(m.sections[0].lines[0].kind, 'chords');
  assert.equal(m.sections[1].lines[2].kind, 'comment');
  const seg = m.sections[1].lines[0].segments;
  assert.deepEqual(seg.map((s) => [s.chord, s.text]), [['D', 'Señor mi Dios, al con'], ['A', 'templar los cielos']]);
  assert.equal(SRC.slice(seg[1].chordStart, seg[1].chordEnd), '[A]', 'guarda la posición exacta en el texto');
  assert.ok(!m.chords.has('Hold'));
  const last = m.sections[2].lines[1].segments.at(-1);
  assert.equal(last.annotation, 'Hold', 'lo que no es acorde queda como nota');
});

test('acepta directivas ChordPro estándar', () => {
  const m = cp.parse('{start_of_chorus: Coro}\n[G]Hola\n{end_of_chorus}\n{sov}\n[C]Mundo\n{eov}');
  assert.deepEqual(m.sections.map((s) => s.type), ['chorus', 'verse']);
});

test('cambiar la tonalidad del cifrado guardado', () => {
  const out = cp.transposeSource(SRC, 2, { key: 'E' });
  assert.match(out, /\{key: E\}/);
  assert.match(out, /\[E\]Señor mi Dios, al con\[B\]templar/);
  assert.match(out, /can\[B\/D#\]ción/);
  assert.match(out, /\| E  B \| C#m A \|  x2/, 'conserva columnas en líneas de compases');
  assert.match(out, /\[Hold\]/, 'no toca lo que no es acorde');
  assert.match(out, /\{c: Subir intensidad\}/);
});

test('convierte "acordes arriba" a acordes en la letra y de regreso', () => {
  const pasted = 'VERSO 1\nD              A\nSeñor mi Dios, al contemplar los cielos\n   Bm               G\nEl firmamento y las estrellas mil';
  const conv = cp.fromChordsOverLyrics(pasted);
  assert.match(conv, /^\[VERSO 1\]/);
  assert.match(conv, /\[D\]Señor mi Dios, \[A\]al contemplar/);
  assert.match(conv, /El \[Bm\]firmamento y las \[G\]estrellas/);
  const back = cp.toChordsOverLyrics(cp.parse(conv));
  assert.match(back, /D +A\nSeñor mi Dios, al contemplar los cielos/);
  assert.equal(cp.toLyrics(cp.parse(conv)).split('\n')[1], 'Señor mi Dios, al contemplar los cielos');
});

test('vista HTML transpone y escapa el texto', () => {
  const html = chartHTML(cp.parse('[Verso]\n[D]<b>hola</b>'), { semis: 2, key: 'E' });
  assert.match(html, /<b class="ch">E<\/b>/);
  assert.ok(html.includes('&lt;b&gt;hola&lt;/b&gt;'));
  const ed = chartHTML(cp.parse('[D]Hola'), { editable: true });
  assert.match(ed, /data-cs="0" data-ce="3"/);
  assert.match(ed, /data-off="3">H/);
});

test('diagramas: sufijos de guitarra existen en la base y piano marca las notas', () => {
  const db = JSON.parse(readFileSync(new URL('../vendor/chords-db/guitar.json', import.meta.url)));
  for (const suf of ['', 'm', '7', 'maj7', 'm7', 'sus4', 'sus2', 'add9', 'dim', 'dim7', 'aug', 'm7b5', '6/9', '9', '13']) {
    const name = dbSuffix(suf);
    assert.ok(name, `mapea ${suf}`);
    assert.ok(db.chords.D.some((e) => e.suffix === name), `D${suf} existe en la base`);
  }
  const svg = pianoSVG('C');
  assert.equal((svg.match(/class="pw on"/g) || []).length, 3, 'C E G iluminadas');
});

// ---------- Cifrados guardados ----------

beforeEach(fresh);

async function setup() {
  const admin = await churchWithAdmin();
  const song = await lib.createSong(admin, { title: 'Cuán grande es Él', originalKey: 'D', bpm: 72, lyrics: 'Señor mi Dios' });
  const { arrangements } = await lib.getSong(admin, song.id);
  return { admin, song, arr: arrangements[0] };
}

test('un cifrado por arreglo e instrumento, sin duplicar la canción', async () => {
  const { admin, song, arr } = await setup();
  const g = await charts.createChart(admin, { songId: song.id, arrangementId: arr.id, source: SRC });
  assert.equal(g.key, 'D', 'toma la tonalidad del arreglo');
  await charts.createChart(admin, { songId: song.id, arrangementId: arr.id, instrument: 'Piano', source: SRC });
  await assert.rejects(charts.createChart(admin, { songId: song.id, arrangementId: arr.id, instrument: 'piano' }), /Ya hay un cifrado para piano/);
  await assert.rejects(charts.createChart(admin, { songId: song.id, arrangementId: arr.id }), /cifrado general/);
  const acu = await lib.createArrangement(admin, song.id, { name: 'Acústica', key: 'E' });
  const c3 = await charts.createChart(admin, { songId: song.id, arrangementId: acu.id, instrument: 'Guitarra', source: SRC, key: 'D' });
  assert.equal((await charts.listForSong(admin, song.id)).length, 3);
  assert.equal((await lib.listSongs(admin)).length, 1);
  await lib.deleteArrangement(admin, acu.id);
  await assert.rejects(charts.getChart(admin, c3.id), /no encontrado/, 'se borra con su arreglo');
});

test('editar con control de versiones, validar tono y avisar al equipo', async () => {
  const { admin, song, arr } = await setup();
  const vocal = await memberWithRole(admin, 'vocalista');
  const c = await charts.createChart(admin, { songId: song.id, arrangementId: arr.id, source: SRC });
  const up = await charts.updateChart(admin, c.id, { source: cp.transposeSource(SRC, 2, { key: 'E' }), key: 'E', style: { size: 99, font: 'serif', chordColor: 'red' } }, 1);
  assert.equal(up.key, 'E');
  assert.equal(up.style.size, 40, 'tamaño limitado');
  assert.equal(up.style.font, 'serif');
  assert.equal(up.style.chordColor, '#c9a961', 'color inválido se ignora');
  await assert.rejects(charts.updateChart(admin, c.id, { source: 'x' }, 1), (e) => e.name === 'ConflictError');
  await assert.rejects(charts.updateChart(admin, c.id, { key: 'H' }), /no válida/);
  const n = await activity.forUser(vocal.user.id);
  assert.ok(n.some((x) => /actualizó el cifrado/.test(x.text)));
});

test('permisos y aislamiento de cifrados', async () => {
  const { admin, song, arr } = await setup();
  const musico = await memberWithRole(admin, 'musico');
  const c = await charts.createChart(admin, { songId: song.id, arrangementId: arr.id, source: SRC });
  assert.equal((await charts.getChart(musico, c.id)).id, c.id, 'el músico lo ve');
  await assert.rejects(charts.updateChart(musico, c.id, { source: '' }), /permiso/);
  await assert.rejects(charts.createChart(musico, { songId: song.id, arrangementId: arr.id, instrument: 'Bajo' }), /permiso/);
  const other = await churchWithAdmin();
  await assert.rejects(charts.getChart(other, c.id), /no encontrado/);
  await assert.rejects(charts.createChart(other, { songId: song.id, arrangementId: arr.id }), /no encontrada/);
  await lib.deleteSong(admin, song.id);
  assert.equal((await charts.listAll(admin)).length, 0, 'se borra con la canción');
});

test('líneas de ritmo, acordes con paréntesis y capo del documento', () => {
  const src = '{c: Capo 4}\n[Intro]\nC    Em7   G (G#)\n/ . . / . . . /\n';
  const m = cp.parse(src);
  assert.equal(m.meta.capo, 4);
  const [ch, rh] = m.sections.find((x) => x.label === 'Intro').lines;
  assert.equal(ch.kind, 'chords');
  assert.ok(ch.aligned);
  assert.equal(rh.kind, 'rhythm');
  assert.equal(cp.isChordLine('C Em7 Dm7 Em Fm F# G ('), true);
  assert.equal(cp.isChordLine('Te alabo Señor'), false);
  assert.equal(cp.isRhythmLine('/ . . / . . . .'), true);
  assert.equal(cp.isRhythmLine('---'), false);
  // Transponer conserva columnas, paréntesis y el ritmo
  const up = cp.transposeSource(src, 2);
  assert.match(up, /D    F#m7  A \(A#\)/);
  assert.match(up, /\/ \. \. \/ \. \. \. \//);
  const h = chartHTML(m, {});
  assert.match(h, /cl-pre cl-chords-pre/);
  assert.match(h, /cl-rhythm/);
  assert.match(cp.toChordsOverLyrics(m), /C {4}Em7 {3}G \(G#\)\n\/ \. \./);
});
