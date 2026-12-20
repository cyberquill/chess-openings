import type { Move } from 'chess.js';

const KEY = 'co.sound';
let ctx: AudioContext | undefined;

export const soundOn = (): boolean => localStorage.getItem(KEY) !== 'off';
export const setSound = (on: boolean): void => localStorage.setItem(KEY, on ? 'on' : 'off');

/** Short synthesized wooden "tock" (no audio assets needed). */
function tock(freq: number, dur: number, gain: number): void {
  ctx ??= new AudioContext();
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.5, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur);
}

export function playSound(m: Move | 'error' | 'success'): void {
  if (!soundOn()) return;
  try {
    if (m === 'error') return tock(140, 0.18, 0.25);
    if (m === 'success') {
      tock(660, 0.12, 0.2);
      setTimeout(() => tock(990, 0.16, 0.2), 110);
      return;
    }
    if (m.san.includes('+') || m.san.includes('#')) {
      tock(520, 0.09, 0.35);
      setTimeout(() => tock(520, 0.09, 0.25), 90);
    } else if (m.captured) tock(380, 0.11, 0.45);
    else if (m.san.startsWith('O-O')) {
      tock(300, 0.08, 0.35);
      setTimeout(() => tock(300, 0.08, 0.3), 80);
    } else tock(300, 0.08, 0.35);
  } catch {
    /* audio unavailable */
  }
}
