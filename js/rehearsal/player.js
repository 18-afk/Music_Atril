// Reproductor de ensayo en el hilo principal: decodifica las pistas, calcula
// su onda y se las pasa al worklet (worklet.js), que es quien suena.

import { toInt16 } from './worklet.js';
import { computePeaks, getPeaks, savePeaks } from './setups.js';

const WORKLET_URL = new URL('./worklet.js', import.meta.url);

export class RehearsalPlayer {
  constructor() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC || !globalThis.AudioWorkletNode) throw new Error('Este navegador no tiene el audio necesario para el ensayo (Web Audio con AudioWorklet). Actualiza Safari o Chrome.');
    // En iPhone, sin esto el interruptor de silencio apaga el audio de la página.
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch {}
    this.ac = new AC({ latencyHint: 'playback' });
    this.node = null;
    this.state = { sec: 0, playing: false, counting: false, dur: 0, at: performance.now() };
    this.rate = 1;
    this.onstate = null;
    this.onended = null;
    this.peaks = new Map(); // fileId → { peaks: Uint8Array, duration }
    this.ready = this.init();
    this.ready.catch(() => {});
  }

  async init() {
    await this.ac.audioWorklet.addModule(WORKLET_URL);
    this.node = new AudioWorkletNode(this.ac, 'rehearsal-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node.connect(this.ac.destination);
    this.node.port.onmessage = (e) => {
      const m = e.data;
      if (m.t === 'pos') {
        this.state = { sec: m.sec, playing: m.playing, counting: m.counting, dur: m.dur, at: performance.now() };
        this.onstate?.(this.state);
      } else if (m.t === 'ended') this.onended?.();
    };
  }

  send(m, transfer) {
    if (this.node) this.node.port.postMessage(m, transfer || []);
    else this.ready.then(() => this.node.port.postMessage(m, transfer || []));
  }

  /**
   * Carga las pistas una por una (para no tener dos decodificadas a la vez).
   * tracks: [{ id, name, getBlob: () => Promise<Blob> }]. Devuelve los errores por pista.
   */
  async load(tracks, gains, onProgress) {
    await this.ready;
    const errors = [];
    let i = 0;
    for (const t of tracks) {
      onProgress?.(i++, tracks.length, t.name);
      try {
        const blob = await t.getBlob();
        const buf = await this.ac.decodeAudioData(await blob.arrayBuffer());
        const chans = [];
        for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
        let peaks = await getPeaks(t.id).catch(() => null);
        if (!peaks) {
          peaks = computePeaks(chans, buf.sampleRate);
          savePeaks(t.id, peaks, buf.duration).catch(() => {});
        }
        this.peaks.set(t.id, { peaks, duration: buf.duration });
        const l = toInt16(chans[0]);
        const r = chans[1] ? toInt16(chans[1]) : null;
        this.send({ t: 'track', id: t.id, l, r, gain: gains[t.id] ?? 1 }, r ? [l.buffer, r.buffer] : [l.buffer]);
      } catch (e) {
        errors.push({ name: t.name, error: e?.message || String(e) });
      }
    }
    onProgress?.(tracks.length, tracks.length);
    return errors;
  }

  /** Posición estimada ahora mismo (entre mensajes del worklet). */
  now() {
    const s = this.state;
    if (!s.playing || s.counting) return s.sec;
    const t = s.sec + ((performance.now() - s.at) / 1000) * this.rate;
    return s.dur ? Math.min(s.dur, t) : t;
  }

  async play(countBeats = 0) {
    await this.ready;
    if (this.ac.state !== 'running') await this.ac.resume();
    this.send({ t: 'play', count: countBeats });
  }

  pause() {
    this.send({ t: 'pause' });
  }

  seek(sec) {
    this.state = { ...this.state, sec, at: performance.now() };
    this.send({ t: 'seek', sec });
  }

  setRate(r) {
    this.rate = r;
    this.send({ t: 'rate', r });
  }

  setLoop(on, a, b) {
    this.send({ t: 'loop', on, a, b });
  }

  setClick(c) {
    this.send({ t: 'click', ...c });
  }

  setGains(g) {
    this.send({ t: 'gains', g });
  }

  dispose() {
    try {
      this.node?.disconnect();
      this.ac.close();
    } catch {}
  }
}
