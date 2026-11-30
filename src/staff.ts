/**
 * The "Staff" control of the customer screen: the way back to the till.
 *
 * Without a staff PIN it takes either a press and hold of about a second (a ring fills while the finger stays
 * down) or three taps in a row. Both are built on Pointer Events with Touch Events as the fallback for old
 * browsers, never on mouse events:
 *  - every press counts as a tap the moment it starts, so a press the system cancels (pointercancel, a scroll
 *    the browser decided on, a notification) still counts towards the three taps;
 *  - the hold is cancelled only by lifting the finger or moving it more than `slop` pixels, not by the small
 *    movement of a resting finger;
 *  - the element captures the pointer, so a finger sliding a little off the edge does not end the hold;
 *  - the keyboard works too (hold Enter or Space, or press it three times), and so does a click without a
 *    pointer (screen readers activate buttons that way).
 * The page sets `touch-action: none` and turns off the iOS callout and text selection on the control.
 */
export interface StaffGestureOptions {
  /** How long to hold (ms). */
  holdMs?: number;
  /** Taps needed. */
  taps?: number;
  /** Longest gap between two taps (ms). */
  tapGapMs?: number;
  /** Movement (px) that cancels a hold. */
  slop?: number;
  /** Use Pointer Events (default: when the browser has them). */
  pointer?: boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  /** Called on every change: holding or not, and taps so far. */
  onProgress?: (s: { holding: boolean; taps: number }) => void;
  onDone: () => void;
}

export class StaffGesture {
  readonly holdMs: number;
  readonly needTaps: number;
  private readonly gap: number;
  private readonly slop: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => number;
  private readonly clearTimer: (id: number) => void;
  private timer = 0;
  private holding = false;
  private pointerId: number | null = null;
  private x = 0;
  private y = 0;
  taps = 0;
  private lastTap = 0;
  private lastDown = -1e12;
  private lastUp = -1e12;
  private keyDown = false;
  private done = false;
  private readonly off: (() => void)[] = [];

  constructor(readonly node: HTMLElement, private readonly o: StaffGestureOptions) {
    this.holdMs = o.holdMs ?? 1000;
    this.needTaps = o.taps ?? 3;
    this.gap = o.tapGapMs ?? 1500;
    this.slop = o.slop ?? 24;
    this.now = o.now ?? (() => Date.now());
    this.setTimer = o.setTimer ?? ((fn, ms) => window.setTimeout(fn, ms));
    this.clearTimer = o.clearTimer ?? ((id) => window.clearTimeout(id));
    const usePointer = o.pointer ?? (typeof window !== 'undefined' && 'PointerEvent' in window);
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      node.addEventListener(type, fn as EventListener, opts);
      this.off.push(() => node.removeEventListener(type, fn as EventListener, opts));
    };
    if (usePointer) {
      on('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        try {
          node.setPointerCapture?.(e.pointerId);
        } catch {
          /* synthetic event or capture refused */
        }
        this.down(e.pointerId, e.clientX, e.clientY);
      });
      on('pointermove', (e) => this.move(e.pointerId, e.clientX, e.clientY));
      on('pointerup', (e) => this.up(e.pointerId));
      on('pointercancel', (e) => this.up(e.pointerId));
      // Without these, iOS may start a text selection, a callout or a double-tap zoom on a long press.
      on('touchstart', (e) => {
        if (e.cancelable) e.preventDefault();
      }, { passive: false });
    } else {
      on('touchstart', (e) => {
        if (e.cancelable) e.preventDefault();
        const tv = e.changedTouches[0];
        if (tv) this.down(tv.identifier, tv.clientX, tv.clientY);
      }, { passive: false });
      on('touchmove', (e) => {
        const tv = e.changedTouches[0];
        if (tv) this.move(tv.identifier, tv.clientX, tv.clientY);
      }, { passive: true });
      on('touchend', (e) => {
        const tv = e.changedTouches[0];
        if (tv) this.up(tv.identifier);
      });
      on('touchcancel', (e) => {
        const tv = e.changedTouches[0];
        if (tv) this.up(tv.identifier);
      });
    }
    on('contextmenu', (e) => e.preventDefault());
    on('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (e.repeat || this.keyDown) return;
      this.keyDown = true;
      this.down(-1, 0, 0);
    });
    on('keyup', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      this.keyDown = false;
      this.up(-1);
    });
    // A click with no press before it: a screen reader (or another assistive tool) activated the button.
    on('click', (e) => {
      e.preventDefault();
      if (this.done || this.now() - Math.max(this.lastDown, this.lastUp) < 800) return;
      this.tap();
    });
  }

  /** Taps still needed. */
  get tapsLeft(): number {
    return Math.max(0, this.needTaps - this.taps);
  }

  private emit(): void {
    this.o.onProgress?.({ holding: this.holding, taps: this.taps });
  }

  private tap(): boolean {
    const tv = this.now();
    if (tv - this.lastTap > this.gap) this.taps = 0;
    this.taps += 1;
    this.lastTap = tv;
    if (this.taps >= this.needTaps) {
      this.finish();
      return true;
    }
    this.emit();
    return false;
  }

  private down(id: number, x: number, y: number): void {
    if (this.done) return;
    this.lastDown = this.now();
    if (this.holding && this.pointerId !== id) return; // a second finger: the first one decides
    if (this.tap()) return;
    this.stopHold();
    this.pointerId = id;
    this.x = x;
    this.y = y;
    this.holding = true;
    this.timer = this.setTimer(() => {
      this.timer = 0;
      if (this.holding) this.finish();
    }, this.holdMs);
    this.emit();
  }

  private move(id: number, x: number, y: number): void {
    if (!this.holding || id !== this.pointerId) return;
    if (Math.hypot(x - this.x, y - this.y) > this.slop) {
      this.stopHold();
      this.emit();
    }
  }

  private up(id: number): void {
    this.lastUp = this.now();
    if (!this.holding || id !== this.pointerId) return;
    this.stopHold();
    this.emit();
  }

  private stopHold(): void {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = 0;
    this.holding = false;
    this.pointerId = null;
  }

  private finish(): void {
    this.stopHold();
    this.taps = 0;
    this.done = true;
    this.emit();
    // After the event that finished it has run its course (its touchstart is still cancelled by this control,
    // so the lift of the finger cannot click whatever the till shows under it next).
    this.setTimer(() => this.o.onDone(), 0);
  }

  /** Ready for another round (the control is reused). */
  reset(): void {
    this.stopHold();
    this.taps = 0;
    this.done = false;
    this.emit();
  }

  destroy(): void {
    this.stopHold();
    for (const f of this.off) f();
    this.off.length = 0;
  }
}
