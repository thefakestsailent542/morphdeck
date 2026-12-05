/** Lightweight muteable WebAudio sound effects for tactile gameplay feedback. */

let ctx: AudioContext | null = null;
let muted = false;

function getCtx(): AudioContext | null {
  if (muted || typeof window === "undefined") return null;
  if (!ctx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) ctx = new AudioCtx();
  }
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

export function setSfxMuted(val: boolean): void {
  muted = val;
}

export function isSfxMuted(): boolean {
  return muted;
}

function tone(freq: number, dur: number, type: OscillatorType = "sine", gainVal = 0.08, delay = 0) {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(gainVal, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + dur);
}

export function playCardSnap(): void {
  tone(520, 0.07, "triangle", 0.09, 0);
  tone(780, 0.09, "triangle", 0.07, 0.05);
}

export function playGoodChime(): void {
  tone(587.33, 0.12, "sine", 0.08, 0);
  tone(880, 0.18, "sine", 0.08, 0.09);
}

export function playClashBuzz(): void {
  tone(175, 0.14, "sawtooth", 0.06, 0);
  tone(145, 0.18, "sawtooth", 0.05, 0.11);
}

export function playVictoryChord(): void {
  tone(523.25, 0.25, "triangle", 0.08, 0);
  tone(659.25, 0.28, "triangle", 0.08, 0.08);
  tone(783.99, 0.32, "triangle", 0.08, 0.16);
  tone(1046.5, 0.45, "triangle", 0.09, 0.24);
}
