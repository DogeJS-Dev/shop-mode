import { formatScaled } from './money.js';

export interface PaymentLink {
  address: string;
  koinu: bigint;
  label?: string;
  message?: string;
}

/** dogecoin:ADDRESS?amount=12.34000042&label=Shop. Amount is the exact decimal DOGE string, never a float. */
export function buildPaymentLink(p: PaymentLink): string {
  const q: string[] = [];
  if (p.koinu > 0n) q.push('amount=' + formatScaled(p.koinu, 8, 0));
  if (p.label) q.push('label=' + encodeURIComponent(p.label));
  if (p.message) q.push('message=' + encodeURIComponent(p.message));
  return 'dogecoin:' + p.address + (q.length ? '?' + q.join('&') : '');
}
