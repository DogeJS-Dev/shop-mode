/**
 * Drag to reorder (0.8), by touch, pen and mouse, for the item grid in Edit mode, the Catalogue's item list and
 * its category chips. Two ways to start, so scrolling never turns into a drag by accident:
 *   - from a handle (a grip on the tile or row): the handle does not scroll the page (touch-action: none), so a
 *     drag starts as soon as it moves;
 *   - press and hold the thing itself (no handle): a touch must stay still for `holdMs` first (moving earlier is
 *     a scroll, and stays one); a mouse starts after a few pixels with the button down.
 * While dragging, the lifted element follows the pointer and the others make room with a short animation (none
 * with reduced motion); the list scrolls when the pointer nears its edge. Escape or a cancelled touch puts it
 * back. The click that ends a drag is swallowed. The keyboard path is the caller's: the handle is a button that
 * moves its item with the arrow keys (see `keyMove`).
 */

export interface DragSortOptions {
  /** The element whose children are sorted. */
  container: HTMLElement;
  /** The sortable children (a selector matched on direct children or their wrappers). */
  items: string;
  /** A handle inside each item: drags start from it at once. Without it, press and hold the item. */
  handle?: string;
  holdMs?: number;
  /** Called with the item's position before and after (indexes among the items). Not called when unmoved. */
  onDrop(from: number, to: number): void;
  /** A drag started or ended (to pause other gestures). */
  onActive?(on: boolean): void;
}

const MOVE_PX = 8;

export function dragSort(o: DragSortOptions): () => void {
  const c = o.container;
  const holdMs = o.holdMs ?? 380;
  let timer = 0;
  let startX = 0;
  let startY = 0;
  let pid = -1;
  let item: HTMLElement | null = null;
  let ph: HTMLElement | null = null;
  let from = -1;
  let offX = 0;
  let offY = 0;
  let dragging = false;
  let armed = false;
  let swallow = false;
  let lastX = 0;
  let lastY = 0;
  let raf = 0;
  const reduce = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  /** Where an item sits in the layout, without the slide it may be in the middle of (FLIP transforms). */
  const placed = (n: HTMLElement): { left: number; top: number; right: number; bottom: number; width: number; height: number } => {
    const r = n.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    const tf = n.style.transform ? getComputedStyle(n).transform : 'none';
    const m = /matrix\(([^)]+)\)/.exec(tf);
    if (m) {
      const v = (m[1] as string).split(',').map(Number);
      dx = v[4] ?? 0;
      dy = v[5] ?? 0;
    }
    return { left: r.left - dx, top: r.top - dy, right: r.right - dx, bottom: r.bottom - dy, width: r.width, height: r.height };
  };
  const list = () => Array.from(c.querySelectorAll<HTMLElement>(o.items)).filter((n) => n !== item && !n.classList.contains('sh-drag-ph'));
  const scroller = (): HTMLElement | null => {
    for (let n: HTMLElement | null = c; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 2) return n;
    }
    return (document.scrollingElement as HTMLElement | null) ?? null;
  };

  const begin = (x: number, y: number) => {
    if (!item) return;
    dragging = true;
    o.onActive?.(true);
    const r = item.getBoundingClientRect();
    from = Array.from(c.querySelectorAll<HTMLElement>(o.items)).indexOf(item);
    offX = x - r.left;
    offY = y - r.top;
    ph = document.createElement(item.tagName === 'LI' ? 'li' : 'div');
    ph.className = 'sh-drag-ph';
    ph.style.width = r.width + 'px';
    ph.style.height = r.height + 'px';
    ph.setAttribute('aria-hidden', 'true');
    item.before(ph);
    item.classList.add('is-dragging');
    Object.assign(item.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: '60', pointerEvents: 'none', margin: '0' });
    document.documentElement.classList.add('sh-dragging');
    try {
      navigator.vibrate?.(8);
    } catch {
      /* not allowed */
    }
    move(x, y);
  };

  /** Moves the placeholder to where the pointer is, animating the others into their new places (FLIP). */
  const move = (x: number, y: number) => {
    if (!item || !ph) return;
    lastX = x;
    lastY = y;
    item.style.transform = `translate(${x - offX - parseFloat(item.style.left)}px, ${y - offY - parseFloat(item.style.top)}px) scale(1.03)`; // i18n-ignore (CSS)
    // Over the gap it left (the placeholder): it stays there.
    const pr = ph.getBoundingClientRect();
    if (x >= pr.left && x <= pr.right && y >= pr.top && y <= pr.bottom) return;
    const others = list();
    let target: HTMLElement | null = null;
    let best = Infinity;
    for (const n of others) {
      const r = placed(n);
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      const d = inside ? -1 : Math.hypot(cx - x, cy - y);
      if (d < best) {
        best = d;
        target = n;
      }
    }
    if (!target) return;
    const tr = placed(target);
    // Before or after the target: by the side of its centre the pointer is on (rows: up/down; grids: reading order).
    const sameRow = Math.abs(tr.top - ph.getBoundingClientRect().top) < tr.height / 2;
    const after = sameRow ? x > tr.left + tr.width / 2 : y > tr.top + tr.height / 2;
    const ref = after ? target.nextElementSibling : target;
    if (ref === ph || (after && target.nextElementSibling === ph) || (!after && target.previousElementSibling === ph)) return;
    const rects = new Map(others.map((n) => [n, n.getBoundingClientRect()]));
    target.parentElement?.insertBefore(ph, ref);
    if (reduce()) return;
    for (const n of others) {
      const a = rects.get(n) as DOMRect;
      const b = placed(n);
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (!dx && !dy) continue;
      n.style.transition = 'none';
      n.style.transform = `translate(${dx}px, ${dy}px)`; // i18n-ignore (CSS)
      void n.offsetWidth;
      n.style.transition = 'transform 160ms ease'; // i18n-ignore (CSS)
      n.style.transform = '';
    }
  };

  /** Near the top or bottom edge of the scrolling list: scroll it a little each frame. */
  const autoScroll = () => {
    raf = 0;
    if (!dragging) return;
    const s = scroller();
    // Only once the item has really moved (a drag that starts near an edge does not scroll by itself),
    // and faster the closer the pointer is to the edge.
    if (s && Math.hypot(lastX - startX, lastY - startY) > 24) {
      const r = s === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : s.getBoundingClientRect();
      const edge = 48;
      const into = lastY < r.top + edge ? lastY - (r.top + edge) : lastY > r.bottom - edge ? lastY - (r.bottom - edge) : 0;
      const dy = into ? Math.sign(into) * Math.ceil(Math.min(edge, Math.abs(into)) / 4) : 0;
      if (dy) {
        s.scrollTop += dy;
        move(lastX, lastY);
      }
    }
    raf = window.requestAnimationFrame(autoScroll);
  };

  const listen = (on: boolean) => {
    const f = on ? window.addEventListener.bind(window) : window.removeEventListener.bind(window);
    f('pointermove', onMove as EventListener, { passive: false } as AddEventListenerOptions);
    f('pointerup', onUp as EventListener);
    f('pointercancel', onCancel);
    (on ? document.addEventListener.bind(document) : document.removeEventListener.bind(document))('keydown', onKey as EventListener, true);
  };
  const finish = (drop: boolean) => {
    listen(false);
    window.clearTimeout(timer);
    timer = 0;
    armed = false;
    window.cancelAnimationFrame(raf);
    raf = 0;
    if (!dragging || !item || !ph) {
      item = null;
      return;
    }
    dragging = false;
    const it = item;
    const p = ph;
    const all = Array.from(c.querySelectorAll<HTMLElement>(o.items + ', .sh-drag-ph')).filter((n) => n !== it);
    const to = all.indexOf(p);
    p.replaceWith(it);
    it.classList.remove('is-dragging');
    for (const k of ['position', 'left', 'top', 'width', 'height', 'zIndex', 'pointerEvents', 'margin', 'transform']) it.style.removeProperty(k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()));
    for (const n of list()) {
      n.style.removeProperty('transition');
      n.style.removeProperty('transform');
    }
    document.documentElement.classList.remove('sh-dragging');
    item = null;
    ph = null;
    swallow = true;
    window.setTimeout(() => (swallow = false), 350);
    o.onActive?.(false);
    if (drop && to >= 0 && to !== from) o.onDrop(from, to);
  };

  const onDown = (e: PointerEvent) => {
    if (dragging || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const t = e.target as HTMLElement | null;
    const h = o.handle ? t?.closest<HTMLElement>(o.handle) : null;
    const it = t?.closest<HTMLElement>(o.items);
    if (!it || !c.contains(it) || (o.handle && !h)) return;
    item = it;
    pid = e.pointerId;
    listen(true);
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    armed = !!h || e.pointerType === 'mouse';
    if (h) {
      e.preventDefault();
      try {
        h.setPointerCapture(e.pointerId);
      } catch {
        /* not capturable */
      }
    } else if (e.pointerType !== 'mouse') {
      timer = window.setTimeout(() => {
        timer = 0;
        armed = true;
        begin(lastX, lastY);
        raf = window.requestAnimationFrame(autoScroll);
      }, holdMs);
    }
  };
  const onMove = (e: PointerEvent) => {
    if (!item || e.pointerId !== pid) return;
    lastX = e.clientX;
    lastY = e.clientY;
    const far = Math.hypot(e.clientX - startX, e.clientY - startY) > MOVE_PX;
    if (!dragging) {
      if (timer && far) {
        // Moved before the hold: it is a scroll, not a drag.
        finish(false);
        return;
      }
      if (armed && far) {
        begin(e.clientX, e.clientY);
        raf = window.requestAnimationFrame(autoScroll);
      }
      return;
    }
    e.preventDefault();
    move(e.clientX, e.clientY);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== pid) return;
    finish(dragging);
  };
  const onCancel = () => finish(false);
  const onKey = (e: KeyboardEvent) => {
    if (dragging && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      // Put it back where it was.
      const all = Array.from(c.querySelectorAll<HTMLElement>(o.items)).filter((n) => n !== item);
      const at = all[from];
      if (ph && at) at.before(ph);
      else if (ph && all.length) all[all.length - 1]?.after(ph);
      finish(false);
    }
  };
  const onClick = (e: MouseEvent) => {
    if (!swallow) return;
    swallow = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // While a touch drag is on, the page must not scroll under it.
  const onTouchMove = (e: TouchEvent) => {
    if (dragging || timer) {
      if (dragging) e.preventDefault();
    }
  };
  const onContext = (e: Event) => {
    if (dragging || timer) e.preventDefault();
  };
  c.addEventListener('pointerdown', onDown);
  c.addEventListener('click', onClick, true);
  c.addEventListener('touchmove', onTouchMove, { passive: false });
  c.addEventListener('contextmenu', onContext);
  return () => {
    finish(false);
    c.removeEventListener('pointerdown', onDown);
    c.removeEventListener('click', onClick, true);
    c.removeEventListener('touchmove', onTouchMove);
    c.removeEventListener('contextmenu', onContext);
  };
}

/** Arrow keys on a handle: -1 (up, left) or +1 (down, right), else 0. Home/End: to the start or the end. */
export function keyMove(e: KeyboardEvent): -1 | 1 | 'start' | 'end' | 0 {
  if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') return -1;
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') return 1;
  if (e.key === 'Home') return 'start';
  if (e.key === 'End') return 'end';
  return 0;
}
