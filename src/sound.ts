/** The optional payment chime (Web Audio, no sound file) and a short vibration where the device has one. */

type AudioCtor = typeof AudioContext;
let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (ctx) return ctx;
  const w = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  const C = w.AudioContext ?? w.webkitAudioContext;
  if (!C) return null;
  try {
    ctx = new C();
  } catch {
    ctx = null;
  }
  return ctx;
}

/**
 * Browsers (Safari above all) only let a page make sound after a tap. The till calls this on taps (Charge,
 * the chime switch) so the chime can play later, when the payment arrives with nobody touching the screen.
 */
export function unlockAudio(): void {
  const c = context();
  if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
}

/** Two soft rising notes, about 0.4 s. Silent when audio is unavailable. */
export function chime(): void {
  const c = context();
  if (!c) return;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const t0 = c.currentTime + 0.02;
    for (const [i, f] of [[0, 880], [1, 1318.5]] as const) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const tv = t0 + i * 0.14;
      g.gain.setValueAtTime(0.0001, tv);
      g.gain.exponentialRampToValueAtTime(0.25, tv + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, tv + 0.32);
      o.connect(g).connect(c.destination);
      o.start(tv);
      o.stop(tv + 0.34);
    }
  } catch {
    /* no audio */
  }
}

/** A short buzz on phones that support it (not iPhone or iPad Safari, which have no Vibration API). */
export function vibrate(ms: number | number[]): void {
  try {
    (navigator as Navigator & { vibrate?: (p: number | number[]) => boolean }).vibrate?.(ms);
  } catch {
    /* not allowed */
  }
}
