/**
 * Full screen items (0.7): tiles sized like a real till's. The grid fills the space it has: 3 to 6 columns by
 * width (2 on very narrow screens or with Larger text on a phone), rows by height, tiles between MIN and MAX px
 * tall. More items than fit: pages, swiped sideways (or the arrows), one page at a time, so tiles never shrink
 * as the catalogue grows and never move while a sale is being rung up.
 */
export const FULL_GAP = 10;
export const FULL_MAX_H = 200;

export interface FullLayout {
  cols: number;
  rows: number;
  /** Tiles per page. */
  per: number;
  pages: number;
  /** Tile height (px). */
  tileH: number;
}

/** Columns for a width (px). Larger text: one column fewer (never under 2). */
export function fullCols(w: number, big = false): number {
  const c = w < 300 ? 2 : w < 560 ? 3 : w < 800 ? 4 : w < 1060 ? 5 : 6;
  return Math.max(2, big ? c - 1 : c);
}

/** Smallest tile height for a width: phones 92 px, tablets and computers 112 px (Larger text: +16). */
export function fullMinH(w: number, big = false): number {
  return (w < 560 ? 92 : 112) + (big ? 16 : 0);
}

/**
 * The layout for `n` tiles in a box of `w` x `h` px. With fewer tiles than a page holds, the rows that are used
 * share the height (up to FULL_MAX_H each), so a short catalogue still gets big tiles.
 */
export function fullLayout(w: number, h: number, n: number, big = false): FullLayout {
  const cols = fullCols(w, big);
  const minH = fullMinH(w, big);
  const rows = Math.max(1, Math.floor((h + FULL_GAP) / (minH + FULL_GAP)));
  const per = cols * rows;
  const pages = Math.max(1, Math.ceil(n / per));
  const used = pages === 1 ? Math.max(1, Math.min(rows, Math.ceil(n / cols))) : rows;
  const fill = Math.floor((h - FULL_GAP * (used - 1)) / used);
  // A very short space (a phone held sideways): one row as tall as there is room for, never cut off.
  const tileH = Math.min(Math.max(44, Math.floor(h)), Math.max(minH, Math.min(FULL_MAX_H, fill)));
  return { cols, rows, per, pages, tileH };
}

/** The page (0-based) a scroll position shows. */
export function pageAt(scrollLeft: number, width: number, pages: number): number {
  if (width <= 0) return 0;
  return Math.max(0, Math.min(pages - 1, Math.round(scrollLeft / width)));
}
