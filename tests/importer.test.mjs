import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fresh, churchWithAdmin } from './helpers.mjs';
import { analyze, chordLine, sectionHeader, suggestKey } from '../js/importer/analyze.js';
import * as F from '../js/importer/formats.js';
import * as cp from '../js/chords/chordpro.js';
import * as charts from '../js/chords/charts.js';
import * as lib from '../js/library/songs.js';
import { validateFile } from '../js/library/files.js';

const fixture = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const lines = (s) => s.split('\n');

// Documento de referencia (el mismo con el que se generaron los .docx y .doc de fixtures/).
const EXPECTED = `[Verso 1]
[G]Señor mi Dios, al con[C]templar los cielos
el fi[D]rmamento y las est[G]rellas mil

[Coro]
Mi co[G]razón entona[C] la canción[G]
`;

test('detecta formato por contenido real, no por la extensión', () => {
  assert.equal(F.sniffFormat(fixture('cancion.docx'), 'x.pdf'), 'docx');
  assert.equal(F.sniffFormat(fixture('cancion.doc'), 'x.txt'), 'doc');
  assert.equal(F.sniffFormat(new TextEncoder().encode('%PDF-1.7'), 'a.docx'), 'pdf');
  assert.equal(F.sniffFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'a'), 'image');
  assert.equal(F.sniffFormat(new TextEncoder().encode('G  D\nHola'), 'a.txt'), 'txt');
  assert.equal(F.sniffFormat(new Uint8Array([0, 1, 2, 3, 0, 0, 7, 8]), 'a.bin'), null);
});

test('TXT: UTF-8, ANSI (Windows) y UTF-16; tabulaciones a columnas', () => {
  assert.equal(F.decodeText(new TextEncoder().encode('﻿Canción')), 'Canción');
  assert.equal(F.decodeText(new Uint8Array([0x43, 0x61, 0x6e, 0x63, 0x69, 0xf3, 0x6e])), 'Canción'); // windows-1252
  const u16 = new Uint8Array([0xff, 0xfe, 0x4f, 0, 0x6b, 0]);
  assert.equal(F.decodeText(u16), 'Ok');
  assert.equal(F.expandTabs('G\tD'), 'G       D');
});

test('DOCX y DOC reales (generados con LibreOffice) se reconstruyen igual que el texto', () => {
  const d = F.docxLines(fixture('cancion.docx'));
  const a1 = analyze(d.lines);
  const a2 = analyze(F.docLines(fixture('cancion.doc')));
  for (const a of [a1, a2]) {
    assert.equal(a.title, 'Cuán Grande Es Él');
    assert.equal(a.artist, 'Carl Boberg');
    assert.equal(a.key, 'G'); // «Tono: Sol»
    assert.equal(a.bpm, 72);
    assert.equal(a.timeSig, '3/4');
    assert.equal(a.source, EXPECTED);
  }
  assert.ok(d.fonts.length > 0);
  assert.throws(() => F.docxLines(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), F.ImportError);
  assert.throws(() => F.docLines(new Uint8Array(600)), F.ImportError);
});

test('no inventa tono, BPM ni compás si el documento no los dice', () => {
  const r = analyze(lines(`Mi Dios
[Verso]
G          D
Yo te alabo mi Señor
Em         C
con todo mi corazón`));
  assert.equal(r.key, '');
  assert.equal(r.bpm, null);
  assert.equal(r.timeSig, '');
  assert.equal(r.suggestedKey, 'G'); // solo sugerencia, no se asigna
  assert.ok(r.flags.some((f) => f.kind === 'info' && /no indica la tonalidad/.test(f.msg)));
  assert.ok(r.flags.some((f) => f.kind === 'title')); // título deducido, a confirmar
});

test('datos explícitos: tono latino/menor, tempo, compás, capo, créditos', () => {
  const r = analyze(lines(`Título: Al que está sentado
Key: Bm  ·  Tempo: 68  ·  Time: 6/8
Capo 2
Letra y música: Marco Barrientos

[Coro]
Bm       G
Al que está sentado en el trono
© 2005 Música Integrity`));
  assert.equal(r.title, 'Al que está sentado');
  assert.equal(r.titleGuessed, false);
  assert.equal(r.key, 'Bm');
  assert.equal(r.bpm, 68);
  assert.equal(r.timeSig, '6/8');
  assert.equal(r.capo, 2);
  assert.equal(r.artist, 'Marco Barrientos');
  assert.match(r.notes, /© 2005/);
  assert.ok(!r.source.includes('©'));
  assert.equal(analyze(lines('Canto\nTono: Re menor\nD\nhola')).key, 'Dm');
  assert.equal(analyze(lines('Canto\nTonalidad: Mib\nD\nhola')).key, 'Eb');
});

test('dato dudoso se marca en lugar de adivinar', () => {
  const r = analyze(lines('Canción\nTono: H\nBPM: 900\n[Coro]\nG\nhola'));
  assert.equal(r.key, '');
  assert.equal(r.bpm, null);
  assert.equal(r.flags.filter((f) => f.kind === 'meta').length, 2);
});

test('encabezados de sección en español, inglés y abreviados', () => {
  assert.equal(sectionHeader('VERSO 1').label, 'Verso 1');
  assert.equal(sectionHeader('Pre Coro:').label, 'Pre-coro');
  assert.equal(sectionHeader('CORO (x2)').rep, 2);
  assert.equal(sectionHeader('[Bridge]').label, 'Bridge');
  assert.equal(sectionHeader('V2:').label, 'Verso 2');
  assert.equal(sectionHeader('C:').label, 'Coro');
  assert.equal(sectionHeader('Final').label, 'Final');
  assert.equal(sectionHeader('Intro:  G  D  Em  C').rest.trim(), 'G  D  Em  C');
  assert.ok(sectionHeader('2.').guessed);
  // Letra que empieza como una sección no es encabezado
  assert.equal(sectionHeader('Coro de ángeles canta'), null);
  assert.equal(sectionHeader('Solo a ti Señor'), null);
  assert.equal(sectionHeader('Final del camino veré'), null);
  const r = analyze(lines('Canto\nINTRO: | G | D | x2\n\nCORO x2\nG\nAleluya'));
  assert.equal(r.source, '[Intro]\n| G | D | x2\n\n[Coro]\n{c: Repetir 2 veces}\n[G]Aleluya\n');
  assert.deepEqual(r.sectionTypes, ['intro', 'chorus']);
});

test('líneas de acordes: latino, barras, guiones, y letra que no es acorde', () => {
  assert.ok(chordLine('Sol   Re/Fa#   Mim   Do').sure);
  assert.ok(chordLine('| G  D/F# | Em7  C2 |'));
  assert.deepEqual(chordLine('G-D-Em').items.map((i) => i.chord), ['G', 'D', 'Em']);
  assert.equal(chordLine('A ti sea la gloria'), null);
  assert.equal(chordLine('Mi Dios es fiel'), null);
  assert.equal(chordLine('La la la la'), null); // sin falsos positivos con minúsculas
  const r = analyze(lines('Santo\nLam      Fa        Do\nYo te alabo mi Señor'));
  assert.equal(r.source, '[Lam]Yo te ala[Fa]bo mi Seño[Do]r\n'); // columna exacta del original
});

test('acordes no reconocidos se conservan y se marcan', () => {
  const r = analyze(lines('Canto\n  G     Bh     D        Em\nPor siempre te alabaré mi Dios'));
  assert.match(r.source, /\[Bh\]/);
  assert.ok(r.flags.some((f) => f.kind === 'chord' && /Bh/.test(f.msg)));
  const m = cp.parse(r.source);
  assert.ok(m.sections[0].lines[0].segments.some((s) => s.annotation === 'Bh'));
});

test('OCR: corrige confusiones típicas y lo deja marcado', () => {
  const ocr = (text, conf = 90) => ({ text, conf, xs: [...text].map((_, i) => i * 10), wconf: [{ start: 0, end: text.length, conf }] });
  const r = analyze([ocr('Himno'), ocr('Arn      Cc'), ocr('Gloria a Dios en las alturas')]);
  assert.equal(r.source, '[Am]Gloria a [C]Dios en las alturas\n');
  assert.ok(r.flags.some((f) => f.kind === 'ocr' && /«Arn» → Am/.test(f.msg)));
  const low = analyze([ocr('Himno'), ocr('G     D', 40), ocr('Santo es el Señor', 40)]);
  assert.ok(low.flags.some((f) => /poca claridad/.test(f.msg)));
  assert.ok(low.flags.some((f) => /poco legible/.test(f.msg)));
});

test('posición por coordenadas (PDF/OCR proporcional): el acorde va a la sílaba que queda debajo', () => {
  // Letra proporcional: «Señor» ancho, «mi» angosto. El acorde está sobre «Dios».
  const lyric = 'Señor mi Dios';
  const lx = [0, 9, 18, 27, 36, 45, 50, 56, 59, 64, 73, 77, 86];
  const r = analyze([{ text: 'Canto' }, { text: 'G      D', xs: [0, 8, 16, 24, 32, 40, 48, 59] }, { text: lyric, xs: lx }]);
  assert.equal(r.source, '[G]Señor mi [D]Dios\n');
});

test('PDF: agrupa fragmentos en líneas y lee dos columnas por separado', () => {
  const it = (str, x, y) => ({ str, x, y, w: str.length * 6, h: 10 });
  const items = [];
  const left = ['Verso 1', 'G      D', 'Uno dos tres', 'Em     C', 'cuatro cinco seis', '', 'Coro', 'G', 'Aleluya'];
  const right = ['Puente', 'Am     F', 'Otra letra aqui', 'C      G', 'final del puente', '', 'Final', 'G', 'Amen'];
  left.forEach((s, i) => s && items.push(it(s, 40, 700 - i * 14)));
  right.forEach((s, i) => s && items.push(it(s, 330, 700 - i * 14)));
  const out = F.pdfPageLines(items, 612).map((l) => l.text);
  assert.equal(out.indexOf('Puente') > out.indexOf('Aleluya'), true);
  assert.ok(out.includes('Uno dos tres'));
  // Una línea partida en fragmentos conserva la separación
  const one = F.pdfPageLines([it('G', 40, 700), it('D', 40 + 6 * 7, 700)], 612);
  assert.equal(one[0].text, 'G      D');
  assert.equal(one[0].xs.length, one[0].text.length);
});

test('OCR: palabras → líneas con columnas reales y confianza', () => {
  const w = (text, x0, y0, conf = 90) => ({ text, x0, x1: x0 + text.length * 10, y0, y1: y0 + 14, conf });
  const out = F.ocrLines([w('Dios', 0, 40), w('G', 0, 20), w('D', 70, 21, 50), w('Santo', 50, 40)]);
  assert.equal(out[0].text, 'G      D');
  assert.equal(out[1].text, 'Dios Santo');
  assert.ok(out[0].wconf.find((c) => c.conf === 50));
});

test('ChordPro ya escrito se respeta tal cual', () => {
  const src = '{title: Digno}\n{key: E}\n{tempo: 70}\n\n[Verse 1]\n[E]Digno es el [B]Cordero\n';
  const r = analyze(lines(src));
  assert.equal(r.title, 'Digno');
  assert.equal(r.key, 'E');
  assert.equal(r.bpm, 70);
  assert.equal(r.source, '[Verse 1]\n[E]Digno es el [B]Cordero\n');
  assert.ok(!r.titleGuessed);
});

test('sugerencia de tonalidad solo cuando es clara', () => {
  assert.equal(suggestKey(['G', 'C', 'D', 'Em', 'G']), 'G');
  assert.equal(suggestKey(['Am', 'F', 'C', 'G', 'Am']), 'Am');
  assert.equal(suggestKey(['Bb', 'Eb', 'F', 'Bb']), 'Bb');
  assert.equal(suggestKey(['C', 'F#', 'Ab']), null);
  assert.equal(suggestKey(['G']), null);
});

test('guardar: documentos como archivo original y cifrado con su origen', async () => {
  await fresh();
  const ctx = await churchWithAdmin();
  const docx = new File([fixture('cancion.docx')], 'cancion.docx');
  const doc = new File([fixture('cancion.doc')], 'cancion.doc');
  const txt = new File(['G  D\nHola'], 'letra.txt');
  assert.equal(await validateFile(docx), 'document');
  assert.equal(await validateFile(doc), 'document');
  assert.equal(await validateFile(txt), 'document');
  await assert.rejects(validateFile(new File([fixture('cancion.doc')], 'falso.docx')), /no corresponde/);
  await assert.rejects(validateFile(new File([new Uint8Array([1, 0, 2, 0, 3])], 'bin.txt')), /no corresponde/);

  const song = await lib.createSong(ctx, { title: 'Importada', originalKey: '', timeSig: '' });
  assert.equal(song.timeSig, ''); // sin indicar, no se inventa 4/4
  const { arrangements } = await lib.getSong(ctx, song.id);
  const file = await lib.addFile(ctx, song.id, docx, { arrangementId: arrangements[0].id });
  const chart = await charts.createChart(ctx, {
    songId: song.id,
    arrangementId: arrangements[0].id,
    source: EXPECTED,
    key: '',
    origin: { fileId: file.id, fileName: 'cancion.docx', format: 'docx', method: 'ocr', pending: 2 },
  });
  assert.equal(chart.key, '');
  assert.equal(chart.origin.fileId, file.id);
  assert.equal(chart.origin.method, 'ocr');
  assert.equal(chart.origin.pending, 2);
  assert.equal((await lib.getFileMeta(ctx, file.id)).name, 'cancion.docx');
  assert.equal((await lib.getSong(ctx, song.id)).files[0].kind, 'document');
});

test('intro con ritmo: acordes con paréntesis, líneas «/ . .» y capo', () => {
  const r = analyze(lines(readFileSync(new URL('./fixtures/aguas.txt', import.meta.url), 'utf8')));
  assert.equal(r.title, 'Aguas de libertad');
  assert.equal(r.capo, 4);
  const src = r.source.split('\n');
  assert.equal(src[0], '[Intro]');
  assert.equal(src[5], 'C         Em7        Dm7 Em Fm F#  G (G#)'); // se conservan columnas y paréntesis
  assert.equal(src[6], '/ .   . /  . . . . .  /  . . . . . / . . . . .');
  const m = cp.parse(r.source);
  const intro = m.sections[0].lines;
  assert.deepEqual(intro.map((l) => l.kind), ['chords', 'rhythm', 'chords', 'rhythm', 'chords', 'rhythm']);
  assert.ok(intro[4].aligned);
  assert.deepEqual(intro[4].tokens.filter((t) => t.chord).map((t) => t.chord), ['C', 'Em7', 'Dm7', 'Em', 'Fm', 'F#', 'G', 'G#']);
  assert.ok(r.lineTypes.includes('rhythm'));
});

test('la persona corrige el tipo de una línea y el cifrado se rehace', () => {
  const doc = lines('Himno\nSanto Santo\nG    D   Em\nA ti la gloria\nCoro final');
  const r1 = analyze(doc);
  assert.equal(r1.title, 'Himno');
  assert.equal(r1.lineTypes[1], 'lyrics');
  // «Santo Santo» era el título real; «Coro final» es una sección; «Himno» se ignora.
  const r2 = analyze(doc, { types: { 0: 'ignore', 1: 'title', 4: 'section' } });
  assert.equal(r2.title, 'Santo Santo');
  assert.equal(r2.source, '[G]A ti [D]la g[Em]loria\n\n[Coro final]\n');
  // Forzar una línea de letra como acordes, y una de acordes como letra.
  const r3 = analyze(lines('Canto\nLa Re Mi la\nhola'), { types: { 1: 'chords' } });
  assert.match(r3.source, /\[La\]/);
  const r4 = analyze(lines('Canto\nA E\nhola'), { types: { 1: 'lyrics' } });
  assert.equal(r4.source, 'A E\nhola\n');
});

test('«Por …» solo es autor si parece un nombre', () => {
  assert.equal(analyze(lines('Canto\nPor Marcos Witt\nG\nhola')).artist, 'Marcos Witt');
  assert.equal(analyze(lines('Canto\nPor siempre te alabaré\nG\nhola')).artist, '');
});
