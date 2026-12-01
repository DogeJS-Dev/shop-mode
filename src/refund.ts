/**
 * Refunds done properly (0.8). The till holds no keys and can never send coins, so a refund is paid from the
 * shop's own wallet: the till takes the customer's address (typed, pasted or scanned, checked for the sale's
 * network), works out the DOGE to send back at the rate the sale was paid at, and shows a QR code and a
 * dogecoin: link for the shop owner's wallet to pay. Staff then mark it sent; where payments are checked, the
 * till can look on the chain (through the same service) that it arrived. Every step is added to the sale's
 * history. Reports show refunds apart from the takings (gross, refunds, net).
 */
import { addressHint, addressNetwork, type Network } from './config.js';
import { looksSecret } from './secrets.js';
import { buildPaymentLink } from './uri.js';
import { mulDivRound } from './cart.js';
import { paidAmountOf, refundableOf, type RefundEntry, type Sale } from './sale.js';
import { TIME_SLACK_S, type SeenTx } from './match.js';
import { t } from './i18n.js';

/** Reads what was typed, pasted or scanned as the customer's address: a bare address or a dogecoin: link. */
export function readCustomerAddress(text: string, network: Network): { ok: true; address: string } | { ok: false; reason: string } {
  let v = text.trim();
  if (!v) return { ok: false, reason: '' };
  if (looksSecret(v)) return { ok: false, reason: t('refund.secret') };
  const m = /^dogecoin:(?:\/\/)?([^?\s]+)/i.exec(v);
  if (m) v = decodeURIComponent(m[1] as string);
  const net = addressNetwork(v);
  if (!net) return { ok: false, reason: addressHint(v) };
  if (net !== network) return { ok: false, reason: network === 'mainnet' ? t('refund.wrongNetMain') : t('refund.wrongNetTest') };
  return { ok: true, address: v };
}

/**
 * The DOGE to send back for `amount` (minor units of the sale's currency): the same share of the DOGE the
 * customer paid, so the customer gets back at the rate they paid at (a full refund returns every koinu).
 */
export function refundKoinu(s: Pick<Sale, 'currency' | 'fiatMinor' | 'koinu'>, amount: bigint): bigint {
  const paid = paidAmountOf(s);
  if (amount <= 0n || paid <= 0n) return 0n;
  if (amount >= paid) return BigInt(s.koinu);
  if (s.currency === 'DOGE' || s.fiatMinor === undefined) return amount;
  return mulDivRound(BigInt(s.koinu), amount, paid);
}

/** A checked amount to refund: at most what is left to refund. */
export function refundAmountProblem(s: Sale, amount: bigint | null): string {
  if (amount === null || amount <= 0n) return t('refund.enterAmount');
  if (amount > refundableOf(s)) return t('refund.tooMuch');
  return '';
}

/** The link the shop owner's wallet opens to pay the refund (label: "Refund ABCDE"). */
export function refundLink(e: Pick<RefundEntry, 'to' | 'koinu'>, ref: string): string {
  return buildPaymentLink({ address: e.to, koinu: BigInt(e.koinu), label: t('refund.label', { ref }) });
}

/** The transaction that paid a refund: an output of exactly its DOGE to the customer's address, not older than it. */
export function findRefundTx(e: Pick<RefundEntry, 'to' | 'koinu' | 'at'>, txs: readonly SeenTx[]): SeenTx | null {
  const want = BigInt(e.koinu);
  for (const tx of txs) {
    if (tx.status.confirmed && tx.status.blockTime !== undefined && tx.status.blockTime < Math.floor(e.at / 1000) - TIME_SLACK_S) continue;
    if (tx.outputs.some((o) => o.address === e.to && o.valueKoinu === want)) return tx;
  }
  return null;
}

/** "DCre…zdBP Gq…" style grouping for reading an address back aloud: groups of four. */
export function groupAddress(a: string): string {
  return a.replace(/(.{4})/g, '$1 ').trim();
}

/** Refunds that count (sent or seen). */
export function doneRefunds(s: Pick<Sale, 'refunds'>): RefundEntry[] {
  return (s.refunds ?? []).filter((r) => r.state === 'sent' || r.state === 'seen');
}
