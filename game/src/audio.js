// audio.js — all sound in Sayap Kobar is synthesised with WebAudio.
// Engine hum follows the throttle, wind follows airspeed, and events
// (ring chime, scoop splash, alarm, fanfare) are short oscillator phrases.
// Nothing is loaded from disk; if the browser blocks audio, the game
// simply stays silent.

let ctx = null;
let engineOsc = null, engineGain = null, windSrc = null, windGain = null, windFilter = null;
let muted = false;

export function isMuted() { return muted; }
export function toggleMute() {
  muted = !muted;
  if (engineGain) engineGain.gain.value = muted ? 0 : 0.05;
  if (windGain) windGain.gain.value = muted ? 0 : 0.02;
  return muted;
}

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  } catch { ctx = null; return; }
  // Engine: two detuned saws through a lowpass.
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 62;
  const engineOsc2 = ctx.createOscillator();
  engineOsc2.type = 'sawtooth';
  engineOsc2.frequency.value = 93;
  engineGain = ctx.createGain();
  engineGain.gain.value = 0.05;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 420;
  engineOsc.connect(lp); engineOsc2.connect(lp);
  lp.connect(engineGain); engineGain.connect(ctx.destination);
  engineOsc.start(); engineOsc2.start();
  engineOsc._twin = engineOsc2;
  // Wind: looped noise buffer through a bandpass.
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  windSrc = ctx.createBufferSource();
  windSrc.buffer = buf; windSrc.loop = true;
  windFilter = ctx.createBiquadFilter();
  windFilter.type = 'bandpass'; windFilter.frequency.value = 700; windFilter.Q.value = 0.6;
  windGain = ctx.createGain();
  windGain.gain.value = 0.02;
  windSrc.connect(windFilter); windFilter.connect(windGain); windGain.connect(ctx.destination);
  windSrc.start();
}

export function updateEngine(throttle, speedNorm) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  engineOsc.frequency.setTargetAtTime(52 + throttle * 70, t, 0.1);
  if (engineOsc._twin) engineOsc._twin.frequency.setTargetAtTime(78 + throttle * 105, t, 0.1);
  engineGain.gain.setTargetAtTime(0.03 + throttle * 0.05, t, 0.1);
  windGain.gain.setTargetAtTime(0.008 + speedNorm * 0.05, t, 0.15);
  windFilter.frequency.setTargetAtTime(500 + speedNorm * 900, t, 0.15);
}

function tone(freq, dur, type, vol, when = 0) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(t); o.stop(t + dur + 0.05);
}

export function playRing() { tone(880, 0.18, 'sine', 0.16); tone(1318, 0.3, 'sine', 0.14, 0.09); }
export function playScoop() { tone(300, 0.25, 'triangle', 0.14); tone(180, 0.35, 'triangle', 0.12, 0.08); }
export function playAlarm() { tone(620, 0.16, 'square', 0.07); tone(460, 0.16, 'square', 0.07, 0.2); }
export function playCrash() { tone(90, 0.6, 'sawtooth', 0.2); tone(55, 0.8, 'sawtooth', 0.18, 0.1); }
export function playFanfare() {
  [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.35, 'triangle', 0.14, i * 0.12));
}
export function playClick() { tone(700, 0.06, 'sine', 0.08); }
