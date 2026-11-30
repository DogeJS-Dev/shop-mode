import type { Network } from './config.js';
import type { Source } from './detect.js';
import type { SeenTx } from './match.js';

/** The demo's testnet address, the same one the rest of the site uses. */
export const DEMO_ADDRESS = 'nUCAGGgZEPN1QyknmQe1oAku817bQAFKFt';
export const DEMO_NETWORK: Network = 'testnet';
/** Demo rate: 1 DOGE = 0.08 USD, scaled by 1e8. */
export const DEMO_RATE_E8 = '8000000';
export const DEMO_RATE_SOURCE = 'Demo';

/**
 * A simulated server for the demo. It never touches the network: `pay()` adds a transaction that pays the
 * exact amount, first unconfirmed, then confirmed after `confirmAfterMs`.
 */
export class DemoSource implements Source {
  readonly name = 'demo';
  private txs: SeenTx[] = [];
  private height = 4_000_000;
  private n = 0;
  constructor(private readonly now: () => number = Date.now) {}

  async getTipHeight(): Promise<number> {
    return this.height;
  }
  async getNetwork(): Promise<'testnet'> {
    return 'testnet';
  }
  async getAddressTransactions(address: string): Promise<SeenTx[]> {
    return this.txs.filter((tv) => tv.outputs.some((o) => o.address === address)).map((tv) => ({ ...tv, status: { ...tv.status } }));
  }
  /** Adds the simulated payment and returns its (fake) txid. */
  pay(address: string, koinu: bigint, confirmAfterMs = 0, schedule: (fn: () => void, ms: number) => void = (fn, ms) => void setTimeout(fn, ms)): string {
    this.n += 1;
    const txid = (`de0${this.n}`.padEnd(8, '0') + Math.floor(this.now()).toString(16)).padEnd(64, 'd').slice(0, 64);
    const tx: SeenTx = { txid, outputs: [{ address, valueKoinu: koinu }], status: { confirmed: false } };
    this.txs.unshift(tx);
    const confirm = () => {
      this.height += 1;
      tx.status = { confirmed: true, blockHeight: this.height, blockTime: Math.floor(this.now() / 1000) };
    };
    if (confirmAfterMs <= 0) confirm();
    else schedule(confirm, confirmAfterMs);
    return txid;
  }
}
