import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlayerCore, toInt16 } from '../js/rehearsal/worklet.js';

const SR = 48000;
const sine = (f, sec, amp = 0.5) => {
  const a = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < a.length; i++) a[i] = Math.sin((2 * Math.PI * f * i) / SR) * amp;
  return toInt16(a);
};

function run(core, sec) {
  const n = 128;
  const total = Math.round(sec * SR);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const bl = new Float32Array(n);
  const br = new Float32Array(n);
  for (let o = 0; o < total; o += n) {
    core.render(bl, br, n);
    L.set(bl.subarray(0, Math.min(n, total - o)), o);
    R.set(br.subarray(0, Math.min(n, total - o)), o);
  }
  return { L, R };
}

// Frecuencia por cruces por cero (ascendentes) en un tramo.
function freq(x, from, to) {
  let c = 0;
  let first = -1;
  let last = -1;
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1] < 0 && x[i] >= 0) {
      if (first < 0) first = i;
      last = i;
      c++;
    }
  }
  return ((c - 1) * SR) / (last - first);
}

const rms = (x, a, b) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));

test('a velocidad normal reproduce la pista tal cual y se detiene al final', () => {
  const core = new PlayerCore(SR);
  const s = sine(440, 1);
  core.addTrack('a', s, s);
  core.play();
  const { L } = run(core, 1.2);
  assert.ok(Math.abs(L[1000] - s[1000] / 32768) < 1e-6);
  assert.equal(core.playing, false);
  assert.equal(core.ended, true);
  assert.ok(rms(L, SR + 100, SR + 5000) === 0);
});

test('cambiar la velocidad no cambia el tono (WSOLA)', () => {
  for (const rate of [0.5, 0.75, 1.2]) {
    const core = new PlayerCore(SR);
    const s = sine(440, 4);
    core.addTrack('a', s, s);
    core.setRate(rate);
    core.play();
    const { L } = run(core, 1.5);
    const f = freq(L, SR * 0.2, SR * 1.4);
    assert.ok(Math.abs(f - 440) < 4, `a ${rate}x la frecuencia fue ${f.toFixed(1)} Hz`);
    // avanza en la canción a la velocidad elegida
    assert.ok(Math.abs(core.pos / SR - 1.5 * rate) < 0.01, `posición ${core.pos / SR}`);
    // sin huecos: el nivel se mantiene parejo
    const r1 = rms(L, SR * 0.3, SR * 0.5);
    const r2 = rms(L, SR * 1.0, SR * 1.2);
    assert.ok(Math.abs(r1 - r2) / r1 < 0.08, `nivel ${r1} vs ${r2}`);
  }
});

test('el tramo A‑B se repite', () => {
  const core = new PlayerCore(SR);
  const s = sine(220, 10);
  core.addTrack('a', s, s);
  core.seek(2);
  core.setLoop(true, 2, 3);
  core.play();
  run(core, 2.5);
  assert.ok(core.pos / SR >= 2 && core.pos / SR < 3, `pos ${core.pos / SR}`);
  assert.ok(Math.abs(core.pos / SR - 2.5) < 0.01);
  core.setLoop(false, 2, 3);
  run(core, 1);
  assert.ok(core.pos / SR > 3);
});

test('silencio y solo: solo suena la pista con ganancia', () => {
  const core = new PlayerCore(SR);
  const a = sine(300, 2);
  const b = sine(500, 2);
  core.addTrack('a', a, a);
  core.addTrack('b', b, b);
  core.setGains({ a: 0, b: 1 });
  core.play();
  const { L } = run(core, 1);
  const f = freq(L, SR * 0.1, SR * 0.9);
  assert.ok(Math.abs(f - 500) < 3, `f=${f}`);
});

test('metrónomo: un clic por tiempo, acento en el primero, alineado al primer tiempo', () => {
  const core = new PlayerCore(SR);
  core.setClick({ on: true, bpm: 120, beats: 3, offset: 0.25, gain: 1 });
  core.play();
  const { L } = run(core, 2.3);
  // tiempos en 0.25, 0.75, 1.25, 1.75, 2.25
  const onsets = [];
  for (let i = 1; i < L.length; i++) if (Math.abs(L[i]) > 0.02 && (!onsets.length || i / SR - onsets.at(-1) > 0.1)) onsets.push(i / SR);
  assert.deepEqual(onsets.map((t) => Math.round(t * 100) / 100), [0.25, 0.75, 1.25, 1.75, 2.25]);
  // el primero (acento, 1760 Hz) es más agudo que el segundo
  const f1 = freq(L, Math.round(0.25 * SR), Math.round(0.27 * SR));
  const f2 = freq(L, Math.round(0.75 * SR), Math.round(0.77 * SR));
  assert.ok(f1 > 1600 && f2 < 1300, `${f1} ${f2}`);
});

test('cuenta inicial: suenan los tiempos y luego arranca la canción', () => {
  const core = new PlayerCore(SR);
  const s = sine(440, 5, 0.3);
  core.addTrack('a', s, s);
  core.setClick({ on: false, bpm: 120, beats: 4, offset: 0 });
  core.play(4);
  const { L } = run(core, 2.5);
  // los primeros 2 s son la cuenta (4 tiempos a 120): la canción no avanzó
  assert.ok(Math.abs(core.pos / SR - 0.5) < 0.01, `pos ${core.pos / SR}`);
  assert.ok(rms(L, Math.round(0.1 * SR), Math.round(0.45 * SR)) < 0.01, 'entre clics hay silencio');
  assert.ok(rms(L, Math.round(2.1 * SR), Math.round(2.4 * SR)) > 0.15, 'después suena la pista');
});

test('la cuenta inicial sigue la velocidad elegida', () => {
  const core = new PlayerCore(SR);
  core.setClick({ on: false, bpm: 120, beats: 4 });
  core.setRate(0.5);
  core.play(2);
  run(core, 1.9);
  assert.ok(core.count, 'a la mitad de velocidad, 2 tiempos duran 2 s');
  run(core, 0.2);
  assert.equal(core.count, null);
});
