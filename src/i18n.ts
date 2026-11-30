/**
 * The Shop's words and formats. Every visible string lives in one table (strings/en.ts) under a key;
 * t(key, vars) fills in {names}, picks a plural form with Intl.PluralRules when the entry has one/other forms
 * (the count is vars.n), and numbers, money, dates and times are written with Intl in the chosen language.
 *
 * English is the only language shipped. With English, dates, times and numbers follow the device's own
 * regional format (as before 0.6). A test (test/strings.test.ts) fails when visible text is written straight
 * into the UI code instead of the table.
 */
import { EN } from './strings/en.js';

export type StringKey = keyof typeof EN;
/** One entry: a string, or plural forms (CLDR categories; `other` is required). */
export type Entry = string | { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type Table = { readonly [K in StringKey]?: Entry };
export type Vars = Record<string, string | number | bigint>;

/** Languages offered in Settings. Add one: a table in strings/<code>.ts and a line here. */
export const LOCALES: Record<string, { name: string; table: Table }> = {
  en: { name: 'English', table: EN },
};

/** The chosen language is kept in localStorage so it is known before anything is drawn. */
export const LOCALE_KEY = 'dogejs.shop.locale';

let locale = 'en';
let table: Table = EN;
let plural = new Intl.PluralRules('en');
let numFmt: Intl.NumberFormat | null = null;

/** The language for formats: the device's own when the language is English, else the chosen one. */
export function formatLocale(): string | undefined {
  return locale === 'en' ? undefined : locale;
}

export function setLocale(code: string): boolean {
  const l = LOCALES[code];
  if (!l) return false;
  locale = code;
  table = l.table;
  plural = new Intl.PluralRules(code);
  numFmt = null;
  return true;
}
export function getLocale(): string {
  return locale;
}

try {
  const saved = globalThis.localStorage?.getItem(LOCALE_KEY);
  if (saved) setLocale(saved);
} catch {
  /* storage blocked: English */
}

/** The text for `key`, with {names} filled in. A plural entry is chosen by `vars.n`. */
export function t(key: StringKey, vars?: Vars): string {
  const e: Entry = table[key] ?? EN[key];
  let s: string;
  if (typeof e === 'string') s = e;
  else {
    const n = Number(vars?.n ?? 0);
    const cat = (n === 0 && e.zero !== undefined ? 'zero' : plural.select(n)) as keyof typeof e;
    s = e[cat] ?? e.other;
  }
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => {
    if (!(k in vars)) return m;
    const v = vars[k] as string | number | bigint;
    return k === 'n' && typeof v === 'number' ? fmtNum(v) : String(v);
  });
}

/** A whole number in the language's format: 1,234. */
export function fmtNum(n: number): string {
  numFmt ??= new Intl.NumberFormat(formatLocale(), { maximumFractionDigits: 0 });
  return numFmt.format(n);
}

/** A percentage given in basis points: 1250 -> "12.5%". */
export function fmtPercentBp(bp: number): string {
  return new Intl.NumberFormat(formatLocale(), { style: 'percent', maximumFractionDigits: 2 }).format(bp / 10_000);
}

/** "2:05 PM" */
export function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(formatLocale() ?? [], { hour: '2-digit', minute: '2-digit' });
}
/** "Nov 27, 2026, 2:05 PM" */
export function fmtDateTime(ms: number): string {
  return new Date(ms).toLocaleString(formatLocale() ?? [], { dateStyle: 'medium', timeStyle: 'short' });
}
/** "Friday, November 27, 2026" */
export function fmtDay(ms: number): string {
  return new Date(ms).toLocaleDateString(formatLocale() ?? [], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
/** "Nov 27" */
export function fmtShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString(formatLocale() ?? [], { day: 'numeric', month: 'short' });
}
/** "November 2026" */
export function fmtMonth(ms: number): string {
  return new Date(ms).toLocaleDateString(formatLocale() ?? [], { month: 'long', year: 'numeric' });
}

/**
 * Money in a fiat currency with Intl (exact: the amount is passed as a decimal string, never a float), used for
 * languages other than English. English keeps the till's own format ($3.50, CA$3.50) for continuity.
 */
export function fmtCurrency(minor: bigint, currency: string, decimals = 2): string | null {
  if (locale === 'en') return null;
  try {
    const neg = minor < 0n;
    const abs = neg ? -minor : minor;
    const base = 10n ** BigInt(decimals);
    const text = (neg ? '-' : '') + (abs / base).toString() + '.' + (abs % base).toString().padStart(decimals, '0');
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(text as unknown as number);
  } catch {
    return null;
  }
}

/** "3 days ago", "yesterday", "today" for a past time. */
export function fmtAgo(ms: number, now: number): string {
  const days = Math.floor((now - ms) / 86_400_000);
  const rtf = new Intl.RelativeTimeFormat(formatLocale() ?? 'en', { numeric: 'auto' });
  if (days < 1) {
    const h = Math.floor((now - ms) / 3_600_000);
    return h < 1 ? rtf.format(-Math.max(0, Math.floor((now - ms) / 60_000)), 'minute') : rtf.format(-h, 'hour');
  }
  return rtf.format(-days, 'day');
}
