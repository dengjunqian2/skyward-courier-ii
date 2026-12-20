// WebAudio synthesized sound: engine, wind, ring chime, alarms, stingers. No assets.
export class SoundBank {
  constructor() { this.ctx = null; this.master = null; this.volume = 0.7; this.engine = null; this.wind = null; }
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.startEngine();
      this.startWind();
    } catch (e) { this.ctx = null; }
  }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }
  noiseBuffer() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.03 * w) / 1.03; d[i] = last * 3.2; }
    return buf;
  }
  startEngine() {
    const c = this.ctx;
    const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 55;
    const osc2 = c.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 28;
    const filt = c.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 420; filt.Q.value = 2;
    const gain = c.createGain(); gain.gain.value = 0;
    osc.connect(filt); osc2.connect(filt); filt.connect(gain); gain.connect(this.master);
    osc.start(); osc2.start();
    this.engine = { osc, osc2, filt, gain };
  }
  startWind() {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noiseBuffer(); src.loop = true;
    const filt = c.createBiquadFilter(); filt.type = 'bandpass'; filt.frequency.value = 700; filt.Q.value = 0.6;
    const gain = c.createGain(); gain.gain.value = 0;
    src.connect(filt); filt.connect(gain); gain.connect(this.master);
    src.start();
    this.wind = { src, filt, gain };
  }
  updateEngine(throttle, speed, flying) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = flying ? 42 + throttle * 95 + speed * 0.25 : 0;
    this.engine.osc.frequency.setTargetAtTime(Math.max(30, rpm), t, 0.08);
    this.engine.osc2.frequency.setTargetAtTime(Math.max(15, rpm / 2), t, 0.08);
    this.engine.filt.frequency.setTargetAtTime(300 + throttle * 900, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(flying ? 0.028 + throttle * 0.05 : 0, t, 0.12);
    if (this.wind) {
      this.wind.gain.gain.setTargetAtTime(flying ? Math.min(0.14, speed / 700) : 0, t, 0.15);
      this.wind.filt.frequency.setTargetAtTime(400 + speed * 9, t, 0.15);
    }
  }
  tone(freq, dur, type = 'sine', vol = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  ring(combo = 1) { const base = 660 * Math.pow(1.059, Math.min(12, combo)); this.tone(base, 0.28, 'sine', 0.2); this.tone(base * 1.5, 0.36, 'sine', 0.14, null, 0.06); }
  collect() { this.tone(990, 0.16, 'triangle', 0.16); this.tone(1320, 0.22, 'triangle', 0.12, null, 0.07); }
  alarm() { this.tone(880, 0.16, 'square', 0.07); this.tone(880, 0.16, 'square', 0.07, null, 0.2); }
  click() { this.tone(520, 0.07, 'triangle', 0.1); }
  thud(hard = false) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuffer();
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = hard ? 240 : 420;
    const g = c.createGain(); g.gain.setValueAtTime(hard ? 0.5 : 0.22, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + (hard ? 0.7 : 0.3));
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + 0.8);
    if (hard) this.tone(70, 0.7, 'sine', 0.4, 34);
  }
  splash() {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuffer();
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(1400, t0);
    f.frequency.exponentialRampToValueAtTime(400, t0 + 0.5);
    const g = c.createGain(); g.gain.setValueAtTime(0.3, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + 0.7);
  }
  dropWhistle() { this.tone(1500, 0.8, 'sine', 0.05, 500); }
  success() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.42, 'triangle', 0.17, null, i * 0.13)); }
  fail() { [392, 330, 262].forEach((f, i) => this.tone(f, 0.45, 'triangle', 0.15, null, i * 0.17)); }
  unlock() { [659, 880, 1109, 1319].forEach((f, i) => this.tone(f, 0.35, 'sine', 0.15, null, i * 0.09)); }
  thunder() {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuffer();
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 160;
    const g = c.createGain(); g.gain.setValueAtTime(0.001, t0);
    g.gain.exponentialRampToValueAtTime(0.42, t0 + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.6);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + 1.8);
  }
}
