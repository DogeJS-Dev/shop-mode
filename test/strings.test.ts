/**
 * Translation-ready (0.6): every visible word of the Shop comes from the string table (src/strings/en.ts).
 * This test reads the UI code and fails when visible text is written straight into it (see scan-strings.mjs
 * for what counts as visible), when t() is given a key the table does not have, or when the table has a key
 * nothing uses. Lines marked "i18n-ignore" (sample data, file names, code formats) are not text for people.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { scanSource } from './scan-strings.mjs';
import { EN } from '../src/strings/en.js';

const dir = new URL('../src/', import.meta.url);
/** Files that are not UI: the table itself, the t() helper, CSV column names (a stable file format). */
const NOT_UI = new Set(['i18n.ts', 'index.ts', 'csv.ts', 'demo.ts']);
const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !NOT_UI.has(f));

describe('the string table', () => {
  it('no visible text is hard-coded in the UI code', () => {
    const found: string[] = [];
    for (const f of files) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      const lines = src.split('\n');
      for (const x of scanSource(f, src).found) {
        if (lines[x.line - 1]?.includes('i18n-ignore')) continue;
        found.push(`${f}:${x.line} ${JSON.stringify(x.text)}`);
      }
    }
    expect(found).toEqual([]);
  });
  it('the scanner itself finds text in the positions it should', () => {
    const src = [
      "el('p', {}, 'Hello there');",
      "el('button', { 'aria-label': 'Close' });",
      "node.textContent = `${n} items`;",
      "this.announce('Saved');",
      "return { text: 'Payment seen. Waiting.' };",
      "el('div', { class: 'sh-row is-on', id: 'sh-x' }, 'DOGE');",
      "if (kind === 'paid') x.addEventListener('click', f);",
    ].join('\n');
    expect(scanSource('x.ts', src).found.map((x) => x.text)).toEqual(['Hello there', 'Close', '{} items', 'Saved', 'Payment seen. Waiting.']);
  });
  it('every key used exists, and every key in the table is used', () => {
    const all = files.map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    const used = new Set([...all.matchAll(/\bt\(\s*'([\w.]+)'/g)].map((m) => m[1] as string));
    // keys chosen at run time: t(cond ? 'a.b' : 'c.d')
    for (const m of all.matchAll(/\bt\(\s*[^'()]*\?\s*'([\w.]+)'\s*:\s*'([\w.]+)'/g)) used.add(m[1] as string).add(m[2] as string);
    const keys = Object.keys(EN);
    expect([...used].filter((k) => !(k in EN))).toEqual([]);
    expect(keys.filter((k) => !used.has(k))).toEqual([]);
  });
});
