// @vitest-environment jsdom
// Tests for /shared, the code that Shop, Links and Watch all build from.
import { describe, expect, it, vi } from 'vitest';
import { clear, copyWithFlash, el, flashButton, makeModal } from '../shared/dom.js';
import { fetchQuote, fetchQuotes, parsePriceE8, RateFeed } from '../shared/rate.js';
import { renderCommunityRows } from '../shared/server-ui.js';
import { communityFor, netLabel, serverFailure, validateServerUrl } from '../shared/servers.js';
import { browserStorage } from '../shared/storage.js';

const JSON_OK = '{"dogecoin":{"usd":0.0812,"cad":0.11,"last_updated_at":1700000000}}';
const okFetch = async () => ({ ok: true, status: 200, text: async () => JSON_OK });

describe('shared rate', () => {
  it('parses prices without floats', () => {
    expect(parsePriceE8('0.0812')).toBe(8_120_000n);
    expect(parsePriceE8('1.2e-1')).toBe(12_000_000n);
    expect(parsePriceE8('0')).toBeNull();
    expect(parsePriceE8('-1')).toBeNull();
  });
  it('fetchQuotes and fetchQuote return null on any failure and never throw', async () => {
    expect(await fetchQuotes(async () => { throw new Error('offline'); })).toBeNull();
    expect(await fetchQuotes(async () => ({ ok: false, status: 500, text: async () => '' }))).toBeNull();
    expect(await fetchQuotes(async () => ({ ok: true, status: 200, text: async () => '{}' }))).toBeNull();
    expect((await fetchQuote(okFetch, 'USD', 5))?.priceE8).toBe('8120000');
    expect(await fetchQuote(okFetch, 'GBP')).toBeNull();
  });
  it('RateFeed asks at most once a minute, even after a failure', async () => {
    let now = 1_000;
    const f = vi.fn(async () => { throw new Error('x'); });
    const feed = new RateFeed(f, () => now);
    expect(await feed.refresh()).toBe(false);
    expect(await feed.refresh()).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    now += 61_000;
    await feed.refresh();
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('shared servers', () => {
  it('validates server addresses', () => {
    expect(validateServerUrl('https://example.com/')).toEqual({ ok: true, url: 'https://example.com' });
    expect(validateServerUrl('http://localhost:3000')).toEqual({ ok: true, url: 'http://localhost:3000' });
    for (const bad of ['', 'example.com', 'http://example.com', 'https://u:p@example.com', 'https://example.com/?a=1', 'https://exa mple.com', 'ftp://x.com']) expect(validateServerUrl(bad).ok).toBe(false);
  });
  it('lists community servers per network and names networks plainly', () => {
    expect(communityFor('testnet').map((s) => s.network)).toEqual(['testnet']);
    expect(netLabel('regtest')).toBe('test network');
    expect(netLabel('mainnet')).toBe('main network');
  });
  it('explains failures in plain words', () => {
    expect(serverFailure('TIMEOUT')).toBe('No answer from this server.');
    expect(serverFailure('WRONG_NETWORK', 'mainnet', 'testnet')).toContain('Use a test network server.');
    expect(serverFailure('WRONG_NETWORK', 'unknown')).toBe('This server is on another network.');
    expect(serverFailure(undefined)).toContain('Could not reach');
  });
});

describe('shared storage', () => {
  it('returns null when localStorage throws', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
    expect(browserStorage('probe')).toBeNull();
    if (real) Object.defineProperty(globalThis, 'localStorage', real);
    expect(browserStorage('probe')).not.toBeNull();
  });
});

describe('shared dom', () => {
  it('flashButton marks the button done and restores it', () => {
    vi.useFakeTimers();
    const b = el('button', {}, 'Copy');
    flashButton(b, 'Copied', true, 100);
    expect(b.textContent).toBe('Copied');
    expect(b.classList.contains('is-done')).toBe(true);
    vi.advanceTimersByTime(150);
    expect(b.textContent).toBe('Copy');
    expect(b.classList.contains('is-done')).toBe(false);
    vi.useRealTimers();
  });
  it('copyWithFlash shows a hint, not a green check, when the browser refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('no'); } } });
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    const b = el('button', {}, 'Copy');
    expect(await copyWithFlash(b, 'x')).toBe(false);
    expect(b.textContent).toBe('Press Ctrl+C to copy');
    expect(b.classList.contains('is-done')).toBe(false);
  });
  it('a modal returns focus to its opener when it closes', () => {
    const opener = el('button', {}, 'Open');
    document.body.append(opener);
    const m = makeModal('t', 'Title');
    document.body.append(m.dialog);
    const d = m.dialog as unknown as HTMLDialogElement;
    d.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    d.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
    opener.focus();
    m.open(opener);
    expect(m.dialog.open).toBe(true);
    m.close();
    expect(document.activeElement).toBe(opener);
    clear(document.body);
  });
  it('community rows show Answers and a use button only for servers that answer', async () => {
    const host = el('div');
    const used: string[] = [];
    renderCommunityRows(host, [
      { url: 'https://a.example', operator: 'A', network: 'testnet' },
      { url: 'https://b.example', operator: 'B', network: 'testnet' },
    ], async (s) => (s.url.includes('//a.') ? { ok: true } : { ok: false, reason: 'No answer from this server.' }), (s) => used.push(s.url));
    await new Promise((r) => setTimeout(r, 0));
    const btns = host.querySelectorAll('button');
    expect((btns[0] as HTMLButtonElement).hidden).toBe(false);
    expect((btns[1] as HTMLButtonElement).hidden).toBe(true);
    expect(host.textContent).toContain('Answers');
    expect(host.textContent).toContain('No answer from this server.');
    expect(host.textContent).toContain('test network');
    (btns[0] as HTMLButtonElement).click();
    expect(used).toEqual(['https://a.example']);
    renderCommunityRows(host, [], async () => ({ ok: true }), () => undefined);
    expect(host.textContent).toContain('No community server');
  });
});
