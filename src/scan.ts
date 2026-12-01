/**
 * Barcode scanners (0.7). USB and Bluetooth scanners act as a keyboard: they type the code, a character every
 * few milliseconds, then Enter. People type far slower, so keys that arrive less than GAP_MS apart and end with
 * Enter are read as a scanned code; anything slower is ordinary typing (the keypad gets its digits as before).
 */
import type { QuickItem } from './cart.js';

/** Most scanners send a key every 5-30 ms; a person rarely types two keys within 40 ms, never a whole code. */
export const SCAN_GAP_MS = 40;
/** Shortest code taken as a scan. */
export const SCAN_MIN = 4;

export class ScanReader {
  private buf = '';
  private at = -Infinity;
  private before = '';

  /**
   * Feed every key the till hears. Returns the code (and the keypad entry from before the scan started, so the
   * digits the scanner typed into the amount can be taken back) when a scan has just ended, else null.
   */
  feed(key: string, now: number, entry: string): { code: string; entryBefore: string } | null {
    const fast = now - this.at <= SCAN_GAP_MS;
    if (key === 'Enter') {
      const code = this.buf;
      this.buf = '';
      this.at = -Infinity;
      return fast && code.length >= SCAN_MIN ? { code, entryBefore: this.before } : null;
    }
    if (key.length !== 1 || !/[0-9A-Za-z\-._/]/.test(key)) {
      this.buf = '';
      this.at = -Infinity;
      return null;
    }
    if (!fast) {
      this.buf = '';
      this.before = entry;
    }
    this.buf = (this.buf + key).slice(-32);
    this.at = now;
    return null;
  }
}

/** The till item with this code (case and spaces ignored). */
export function itemByCode(items: readonly QuickItem[], code: string): QuickItem | undefined {
  const k = code.replace(/\s+/g, '').toLowerCase();
  if (!k) return undefined;
  return items.find((i) => i.code && i.code.replace(/\s+/g, '').toLowerCase() === k);
}
