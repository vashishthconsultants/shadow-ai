// Subtle, zero-dependency Web Audio API tactile chimes (Apple-grade audio feedback)
let ctx = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) ctx = new AudioCtx();
  }
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(freq, duration = 0.08, vol = 0.04, type = 'sine', delay = 0) {
  const c = getCtx();
  if (!c) return;
  try {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, c.currentTime + delay);
    gain.gain.setValueAtTime(0.0001, c.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(vol, c.currentTime + delay + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + delay + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(c.currentTime + delay);
    osc.stop(c.currentTime + delay + duration + 0.02);
  } catch {}
}

export function playStartChime() {
  tone(523.25, 0.07, 0.035, 'sine', 0);
  tone(659.25, 0.09, 0.035, 'sine', 0.055);
}

export function playStopChime() {
  tone(587.33, 0.07, 0.03, 'sine', 0);
  tone(440.0, 0.09, 0.03, 'sine', 0.055);
}

export function playSuccessChime() {
  tone(783.99, 0.08, 0.03, 'sine', 0);
}
