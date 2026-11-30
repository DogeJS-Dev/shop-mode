/**
 * The optional staff PIN: 4 digits, stored only as a salted PBKDF2-SHA256 hash. It keeps customers and
 * casual hands out of Settings, history deletion and refund notes. It is a convenience lock, not security
 * against someone holding the unlocked device with developer tools.
 */
import type { PinHash } from './config.js';
import { t } from './i18n.js';

export const PIN_ITERATIONS = 100_000;
/** After this many wrong PINs in a row, wait. */
export const PIN_TRIES = 5;
export const PIN_WAIT_MS = 30_000;
/** How long an unlock lasts without use. */
export const PIN_UNLOCK_MS = 5 * 60_000;

export function isPin(v: string): boolean {
  return /^\d{4}$/.test(v);
}

function hex(b: ArrayBuffer | Uint8Array): string {
  return Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
}
function unhex(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function derive(pin: string, salt: Uint8Array, iter: number): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), t('pin.pbkdf2'), false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: iter }, key, 256);
  return hex(bits);
}

export async function hashPin(pin: string, iter = PIN_ITERATIONS, salt?: Uint8Array): Promise<PinHash> {
  if (!isPin(pin)) throw new RangeError('A PIN is 4 digits.');
  const s = salt ?? globalThis.crypto.getRandomValues(new Uint8Array(16));
  return { salt: hex(s), hash: await derive(pin, s, iter), iter };
}

export async function checkPin(pin: string, h: PinHash): Promise<boolean> {
  if (!isPin(pin)) return false;
  const got = await derive(pin, unhex(h.salt), h.iter);
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ h.hash.charCodeAt(i);
  return diff === 0 && got.length === h.hash.length;
}

export type UnlockResult = { ok: true } | { ok: false; reason: 'wrong'; left: number } | { ok: false; reason: 'wait'; until: number };

/** Remembers an unlock for a few minutes and slows down guessing. */
export class PinLock {
  private until = 0;
  private wrong = 0;
  private waitUntil = 0;
  constructor(private readonly now: () => number = Date.now) {}

  /** True when there is no PIN, or it was entered recently. Using the lock extends it. */
  isOpen(h: PinHash | null): boolean {
    if (!h) return true;
    if (this.now() < this.until) {
      this.until = this.now() + PIN_UNLOCK_MS;
      return true;
    }
    return false;
  }
  lock(): void {
    this.until = 0;
  }
  waitingUntil(): number {
    return this.now() < this.waitUntil ? this.waitUntil : 0;
  }
  async unlock(pin: string, h: PinHash): Promise<UnlockResult> {
    const tv = this.now();
    if (tv < this.waitUntil) return { ok: false, reason: 'wait', until: this.waitUntil };
    if (await checkPin(pin, h)) {
      this.wrong = 0;
      this.until = this.now() + PIN_UNLOCK_MS;
      return { ok: true };
    }
    this.wrong += 1;
    if (this.wrong >= PIN_TRIES) {
      this.waitUntil = this.now() + PIN_WAIT_MS * 2 ** Math.min(4, this.wrong - PIN_TRIES);
      return { ok: false, reason: 'wait', until: this.waitUntil };
    }
    return { ok: false, reason: 'wrong', left: PIN_TRIES - this.wrong };
  }
}
