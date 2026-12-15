// Motor de ensayo: un solo AudioWorkletProcessor reproduce todas las pistas,
// así quedan sincronizadas a la muestra. Aquí también se mezclan (volumen,
// silencio, solo), se cambia la velocidad sin cambiar el tono (WSOLA sobre la
// mezcla, un solo cálculo sin importar cuántas pistas haya), se repite el
// tramo A‑B y se genera el clic del metrónomo y la cuenta inicial.
//
// El archivo no importa nada (algunos navegadores no permiten import dentro
// de un worklet) y exporta PlayerCore para probarlo en Node.

const FRAME = 2048; // ventana de WSOLA (≈ 43–46 ms)
const HOP = FRAME / 2; // salto de salida
const OVL = FRAME - HOP; // tramo que se compara para alinear
const SEEK = 512; // búsqueda ± muestras
const DEC = 4; // diezmado para la búsqueda gruesa
const I16 = 1 / 32768;

export class PlayerCore {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.tracks = new Map(); // id → { l: Int16Array, r: Int16Array, len, gain, cur }
    this.duration = 0; // en muestras (0 = sin pistas)
    this.pos = 0; // posición de la canción (muestras, fraccional)
    this.playing = false;
    this.rate = 1;
    this.loop = { on: false, a: 0, b: 0 };
    this.click = { on: false, bpm: 0, beats: 4, offset: 0, gain: 0.6 };
    this.count = null; // cuenta inicial { left, spb, t, beat }
    this.voices = []; // clics sonando { t, len, f, g }
    this.ended = false;
    this.resetStretch();
    this.win = new Float32Array(FRAME);
    for (let i = 0; i < FRAME; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME); // Hann periódica: suma 1 al 50 %
    this.frameL = new Float32Array(FRAME);
    this.frameR = new Float32Array(FRAME);
    this.refBuf = new Float32Array(OVL / DEC);
    this.candBuf = new Float32Array((2 * SEEK + OVL) / DEC + 1);
    this.fineRef = new Float32Array(256);
    this.fineCand = new Float32Array(256 + 2 * DEC);
  }

  // ---------- pistas y mezcla ----------

  addTrack(id, l, r, gain = 1) {
    this.tracks.set(id, { l, r: r || l, len: l.length, gain, cur: gain });
    this.recalc();
  }

  removeTrack(id) {
    this.tracks.delete(id);
    this.recalc();
  }

  recalc() {
    let d = 0;
    for (const t of this.tracks.values()) d = Math.max(d, t.len);
    this.duration = d;
    if (d && this.pos > d) this.pos = d;
  }

  setGains(g) {
    for (const [id, t] of this.tracks) if (id in g) t.gain = Math.max(0, Math.min(4, Number(g[id]) || 0));
  }

  /** Suma de las pistas en la muestra i (entera), con su ganancia actual. */
  mixInto(start, n, outL, outR, off = 0) {
    for (let k = 0; k < n; k++) {
      outL[off + k] = 0;
      outR[off + k] = 0;
    }
    for (const t of this.tracks.values()) {
      const g = t.cur * I16;
      if (g === 0) continue;
      const a = Math.max(0, start);
      const b = Math.min(t.len, start + n);
      for (let i = a; i < b; i++) {
        outL[off + i - start] += t.l[i] * g;
        outR[off + i - start] += t.r[i] * g;
      }
    }
  }

  mono(start, step, n, out) {
    out.fill(0, 0, n);
    for (const t of this.tracks.values()) {
      const g = t.cur * I16;
      if (g === 0) continue;
      for (let k = 0; k < n; k++) {
        const i = start + k * step;
        if (i >= 0 && i < t.len) out[k] += (t.l[i] + t.r[i]) * g;
      }
    }
  }

  // ---------- transporte ----------

  seek(sec) {
    const max = this.duration || Infinity;
    this.pos = Math.max(0, Math.min(max, sec * this.sr));
    this.ended = false;
    this.resetStretch();
  }

  setRate(r) {
    const v = Math.max(0.5, Math.min(1.2, Number(r) || 1));
    if (v === this.rate) return;
    this.rate = v;
    this.resetStretch();
  }

  setLoop(on, aSec, bSec) {
    const a = Math.max(0, aSec * this.sr);
    const b = Math.max(0, bSec * this.sr);
    this.loop = { on: !!on && b - a > this.sr * 0.25, a: Math.min(a, b), b: Math.max(a, b) };
  }

  setClick(c) {
    this.click = {
      on: !!c.on,
      bpm: Math.max(0, Math.min(320, Number(c.bpm) || 0)),
      beats: Math.max(1, Math.min(16, Math.round(Number(c.beats) || 4))),
      offset: Math.max(0, Number(c.offset) || 0),
      gain: Math.max(0, Math.min(2, Number(c.gain ?? 0.6))),
    };
  }

  play(countBeats = 0) {
    if (this.duration && this.pos >= this.duration - 1) this.pos = 0;
    this.ended = false;
    this.playing = true;
    this.resetStretch();
    const bpm = this.click.bpm;
    this.count = countBeats > 0 && bpm > 0 ? { left: countBeats, spb: (60 / bpm) * this.sr / this.rate, t: 0, beat: 0 } : null;
    this.lastBeat = null;
  }

  pause() {
    this.playing = false;
    this.count = null;
  }

  resetStretch() {
    this.acc = { l: new Float32Array(FRAME), r: new Float32Array(FRAME) };
    this.outQ = { l: new Float32Array(HOP), r: new Float32Array(HOP), n: 0, i: 0 };
    this.ana = this.pos; // posición de análisis del próximo cuadro
    this.prevTail = null; // continuación natural del cuadro anterior
    this.primed = false;
  }

  // ---------- metrónomo ----------

  startClick(accent, gainMul = 1) {
    this.voices.push({ t: 0, len: Math.round(this.sr * 0.045), f: accent ? 1760 : 1175, g: this.click.gain * gainMul * (accent ? 1 : 0.7) });
  }

  renderVoices(outL, outR, k) {
    if (!this.voices.length) return;
    let s = 0;
    for (const v of this.voices) {
      const x = v.t / this.sr;
      s += Math.sin(2 * Math.PI * v.f * x) * Math.exp(-x * 90) * v.g * 0.5;
      v.t++;
    }
    outL[k] += s;
    outR[k] += s;
    if (this.voices.some((v) => v.t >= v.len)) this.voices = this.voices.filter((v) => v.t < v.len);
  }

  /** Revisa si la posición cruzó un tiempo del compás para sonar el clic. */
  checkBeat() {
    const c = this.click;
    if (!c.on || !(c.bpm > 0)) return;
    const spb = (60 / c.bpm) * this.sr;
    const rel = this.pos - c.offset * this.sr;
    if (rel < -0.5) {
      this.lastBeat = null;
      return;
    }
    const n = Math.floor(rel / spb + 1e-9);
    if (n !== this.lastBeat) {
      if (this.lastBeat == null ? rel - n * spb < this.rate * 1.5 : true) this.startClick(((n % c.beats) + c.beats) % c.beats === 0);
      this.lastBeat = n;
    }
  }

  // ---------- WSOLA ----------

  nextFrame() {
    const rate = this.rate;
    let start = Math.round(this.ana);
    if (this.prevTail != null) {
      // Busca, cerca de la posición nominal, el punto que mejor continúa el cuadro anterior.
      const nRef = OVL / DEC;
      this.mono(this.prevTail, DEC, nRef, this.refBuf);
      const lo = start - SEEK;
      const nCand = (2 * SEEK + OVL) / DEC;
      this.mono(lo, DEC, nCand, this.candBuf);
      let best = 0;
      let bestScore = -Infinity;
      const lags = (2 * SEEK) / DEC;
      for (let j = 0; j <= lags; j++) {
        let dot = 0;
        let en = 1e-9;
        for (let k = 0; k < nRef; k++) {
          const c = this.candBuf[j + k];
          dot += this.refBuf[k] * c;
          en += c * c;
        }
        const sc = dot / Math.sqrt(en);
        if (sc > bestScore) {
          bestScore = sc;
          best = j;
        }
      }
      start = lo + best * DEC;
      // Ajuste fino a resolución completa (± DEC).
      const fineRef = this.fineRef;
      const fineCand = this.fineCand;
      this.mono(this.prevTail, 1, 256, fineRef);
      this.mono(start - DEC, 1, 256 + 2 * DEC, fineCand);
      let fb = DEC;
      let fs = -Infinity;
      for (let j = 0; j <= 2 * DEC; j++) {
        let dot = 0;
        let en = 1e-9;
        for (let k = 0; k < 256; k++) {
          const c = fineCand[j + k];
          dot += fineRef[k] * c;
          en += c * c;
        }
        const sc = dot / Math.sqrt(en);
        if (sc > fs) {
          fs = sc;
          fb = j;
        }
      }
      start += fb - DEC;
    }
    this.mixInto(start, FRAME, this.frameL, this.frameR);
    const a = this.acc;
    for (let i = 0; i < FRAME; i++) {
      a.l[i] += this.frameL[i] * this.win[i];
      a.r[i] += this.frameR[i] * this.win[i];
    }
    const q = this.outQ;
    if (!this.primed) {
      // El primer cuadro solo tiene la mitad derecha de la ventana: se compensa la subida.
      for (let i = 0; i < HOP; i++) {
        const w = this.win[i] || 1;
        q.l[i] = w > 0.05 ? a.l[i] / w : 0;
        q.r[i] = w > 0.05 ? a.r[i] / w : 0;
      }
      this.primed = true;
    } else {
      q.l.set(a.l.subarray(0, HOP));
      q.r.set(a.r.subarray(0, HOP));
    }
    q.n = HOP;
    q.i = 0;
    a.l.copyWithin(0, HOP);
    a.r.copyWithin(0, HOP);
    a.l.fill(0, FRAME - HOP);
    a.r.fill(0, FRAME - HOP);
    this.prevTail = start + HOP;
    this.ana += HOP * rate;
  }

  // ---------- render ----------

  /** Llena n muestras de salida. Devuelve false si la canción terminó en este bloque. */
  render(outL, outR, n) {
    for (let k = 0; k < n; k++) {
      outL[k] = 0;
      outR[k] = 0;
    }
    // Suavizado de volumen (≈ 5 ms) para que mover un fader no truene.
    const smooth = 1 - Math.exp(-n / (this.sr * 0.005));
    for (const t of this.tracks.values()) t.cur += (t.gain - t.cur) * (Math.abs(t.gain - t.cur) < 1e-4 ? 1 : smooth);

    let endedNow = false;
    for (let k = 0; k < n; k++) {
      if (this.count) {
        const c = this.count;
        if (c.t === 0 || c.t >= c.spb) {
          if (c.t >= c.spb) c.t -= c.spb;
          if (c.left > 0) {
            this.startClick(c.beat % this.click.beats === 0, this.click.on ? 1 : 1.2);
            c.left--;
            c.beat++;
          } else {
            this.count = null;
            this.lastBeat = null;
          }
        }
        if (this.count) {
          c.t++;
          this.renderVoices(outL, outR, k);
          continue;
        }
      }
      if (!this.playing) {
        this.renderVoices(outL, outR, k);
        continue;
      }
      if (this.loop.on && this.pos >= this.loop.b) {
        this.pos = this.loop.a;
        this.resetStretch();
        this.lastBeat = null;
      }
      if (this.duration && this.pos >= this.duration) {
        this.playing = false;
        this.pos = this.duration;
        this.ended = true;
        endedNow = true;
        this.renderVoices(outL, outR, k);
        continue;
      }
      this.checkBeat();
      if (this.duration) {
        if (this.rate === 1) {
          const i = Math.floor(this.pos);
          for (const t of this.tracks.values()) {
            if (i < t.len && t.cur) {
              outL[k] += t.l[i] * t.cur * I16;
              outR[k] += t.r[i] * t.cur * I16;
            }
          }
        } else {
          const q = this.outQ;
          if (q.i >= q.n) this.nextFrame();
          outL[k] += q.l[q.i];
          outR[k] += q.r[q.i];
          q.i++;
        }
      }
      this.pos += this.rate;
      this.renderVoices(outL, outR, k);
    }
    return !endedNow;
  }
}

/** Convierte un AudioBuffer (o canales Float32) a Int16 para usar la mitad de memoria. */
export function toInt16(f32) {
  const out = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) {
    const v = f32[i] * 32767;
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  }
  return out;
}

if (typeof registerProcessor === 'function') {
  class RehearsalProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.core = new PlayerCore(sampleRate);
      this.tick = 0;
      this.port.onmessage = (e) => this.onMsg(e.data);
    }
    onMsg(m) {
      const c = this.core;
      if (m.t === 'track') c.addTrack(m.id, m.l, m.r, m.gain);
      else if (m.t === 'remove') c.removeTrack(m.id);
      else if (m.t === 'gains') c.setGains(m.g);
      else if (m.t === 'play') c.play(m.count || 0);
      else if (m.t === 'pause') c.pause();
      else if (m.t === 'seek') c.seek(m.sec);
      else if (m.t === 'rate') c.setRate(m.r);
      else if (m.t === 'loop') c.setLoop(m.on, m.a, m.b);
      else if (m.t === 'click') c.setClick(m);
      this.report();
    }
    report() {
      const c = this.core;
      this.port.postMessage({ t: 'pos', sec: c.pos / c.sr, playing: c.playing, counting: !!c.count, ended: c.ended, dur: c.duration / c.sr });
    }
    process(_in, outputs) {
      const out = outputs[0];
      const l = out[0];
      const r = out[1] || out[0];
      const alive = this.core.render(l, r, l.length);
      if (!alive) this.port.postMessage({ t: 'ended' });
      if (++this.tick % 8 === 0) this.report();
      return true;
    }
  }
  registerProcessor('rehearsal-player', RehearsalProcessor);
}
