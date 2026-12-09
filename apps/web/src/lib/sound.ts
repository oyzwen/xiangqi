import checkVoice from '../assets/audio/check.wav';
import checkmateVoice from '../assets/audio/checkmate.wav';

// 走棋音效由 WebAudio 合成，将军和绝杀使用固定配音。
let ctx: AudioContext | null = null;
let enabled = localStorage.getItem('xq.sound') !== 'off';
const voices = {
  check: new Audio(checkVoice),
  checkmate: new Audio(checkmateVoice),
};
for (const voice of Object.values(voices)) voice.preload = 'auto';

export function setSoundEnabled(on: boolean) {
  enabled = on;
  localStorage.setItem('xq.sound', on ? 'on' : 'off');
}
export const soundEnabled = () => enabled;

function ac(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** 木质敲击声：短噪声经带通滤波 */
function knock(freq: number, gain: number, dur = 0.08) {
  const a = ac();
  if (!a) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = a.createBufferSource();
  src.buffer = buf;
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 3;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(a.destination);
  src.start();
}

function tone(freq: number, start: number, dur: number, gain = 0.15) {
  const a = ac();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = 'triangle';
  o.frequency.value = freq;
  const t = a.currentTime + start;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function speak(kind: keyof typeof voices) {
  if (!enabled) return;
  const voice = voices[kind];
  voice.currentTime = 0;
  void voice.play().catch(() => {});
}

export const sound = {
  move: () => knock(1800, 1.2),
  capture: () => {
    knock(1100, 1.8, 0.12);
    knock(2400, 0.6, 0.05);
  },
  check: () => {
    tone(880, 0, 0.12);
    tone(660, 0.13, 0.18);
    speak('check');
  },
  checkmate: () => {
    tone(392, 0, 0.26, 0.19);
    tone(784, 0.12, 0.42, 0.18);
    speak('checkmate');
  },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3)),
  lose: () => [440, 392, 330].forEach((f, i) => tone(f, i * 0.16, 0.35)),
  wrong: () => tone(220, 0, 0.14, 0.14),
  notify: () => tone(988, 0, 0.15, 0.1),
  timeWarning: () => tone(740, 0, 0.16, 0.13),
  timeCritical: () => {
    tone(1047, 0, 0.13, 0.2);
    tone(1047, 0.16, 0.13, 0.2);
  },
};

export function playMoveSound(rec: { captured: boolean; check: boolean }, checkmate = false) {
  if (checkmate) sound.checkmate();
  else if (rec.check) sound.check();
  else if (rec.captured) sound.capture();
  else sound.move();
}
