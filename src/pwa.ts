/**
 * The installed-app parts of the till: display mode, install prompts, the screen wake lock, online state and
 * the service worker (scope /shop/app/ only) with its "Update available" flow. Every browser API is optional.
 */

/** True when running as an installed app (Android/desktop display-mode, or iOS home screen). */
export function isStandalone(w: Window = window): boolean {
  try {
    if (w.matchMedia('(display-mode: standalone)').matches || w.matchMedia('(display-mode: minimal-ui)').matches || w.matchMedia('(display-mode: fullscreen)').matches) return true;
  } catch {
    /* old browser */
  }
  return (w.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone, iPod or iPad (iPadOS reports itself as a Mac with touch). */
export function isIos(n: Navigator = navigator): boolean {
  const ua = n.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (n.maxTouchPoints ?? 0) > 1);
}

export interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Keeps the `beforeinstallprompt` event so an "Install app" button can use it later. */
export class Installer {
  private ev: InstallEvent | null = null;
  installed = false;
  constructor(private readonly onChange: () => void, w: Window = window) {
    w.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.ev = e as InstallEvent;
      this.onChange();
    });
    w.addEventListener('appinstalled', () => {
      this.installed = true;
      this.ev = null;
      this.onChange();
    });
  }
  /**
   * What to offer: the browser's own prompt, the iOS "Add to Home Screen" steps, the menu steps for Android
   * browsers that have not offered their prompt (yet), or nothing (installed already, or a desktop browser
   * without an install prompt).
   */
  kind(): 'prompt' | 'ios' | 'manual' | null {
    if (this.installed || isStandalone()) return null;
    if (this.ev) return 'prompt';
    if (isIos()) return 'ios';
    if (typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent)) return 'manual';
    return null;
  }
  async prompt(): Promise<boolean> {
    const e = this.ev;
    if (!e) return false;
    this.ev = null;
    await e.prompt();
    const choice = await e.userChoice?.catch(() => undefined);
    this.onChange();
    return choice?.outcome === 'accepted';
  }
}

interface Sentinel {
  release(): Promise<void>;
  released?: boolean;
  addEventListener?(tv: 'release', f: () => void): void;
}

/** Holds a screen wake lock while `want` is true; it is taken again when the page comes back into view. */
export class WakeLock {
  private sentinel: Sentinel | null = null;
  private want = false;
  requests = 0;
  constructor(private readonly nav: Navigator = navigator, private readonly doc: Document = document) {
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'visible' && this.want) void this.take();
      if (doc.visibilityState === 'hidden') void this.drop();
    });
  }
  get supported(): boolean {
    return 'wakeLock' in this.nav;
  }
  get held(): boolean {
    return !!this.sentinel && !this.sentinel.released;
  }
  set(want: boolean): void {
    if (want === this.want) return;
    this.want = want;
    if (want) void this.take();
    else void this.drop();
  }
  private async take(): Promise<void> {
    if (!this.supported || this.held || this.doc.visibilityState !== 'visible') return;
    try {
      this.requests += 1;
      const s = (await (this.nav as Navigator & { wakeLock: { request(tv: 'screen'): Promise<Sentinel> } }).wakeLock.request('screen')) as Sentinel;
      if (!this.want) {
        await s.release();
        return;
      }
      this.sentinel = s;
      s.addEventListener?.('release', () => {
        if (this.sentinel === s) this.sentinel = null;
      });
    } catch {
      /* refused (battery saver, not visible, no permission): the screen just follows its normal timeout */
    }
  }
  private async drop(): Promise<void> {
    const s = this.sentinel;
    this.sentinel = null;
    try {
      await s?.release();
    } catch {
      /* already released */
    }
  }
}

/** Calls `onChange(online)` when the browser goes on or offline. */
export function watchOnline(onChange: (online: boolean) => void, w: Window = window): () => boolean {
  w.addEventListener('online', () => onChange(true));
  w.addEventListener('offline', () => onChange(false));
  return () => w.navigator.onLine !== false;
}

/**
 * Registers the till's service worker (scope /shop/app/ only) and calls `onUpdate(apply)` when a new version is
 * waiting; `apply()` activates it and reloads once. The old /shop/ worker of Shop 0.1/0.2 is removed.
 */
export function registerWorker(onUpdate: (apply: () => void) => void, w: Window = window): void {
  const sw = w.navigator.serviceWorker;
  if (!sw) return;
  const secure = w.location.protocol === 'https:' || w.location.hostname === 'localhost' || w.location.hostname === '127.0.0.1';
  if (!secure) return;
  // Shop 0.1/0.2 registered /shop/sw.js for the whole /shop/ folder. The till lives in /shop/app/ now.
  void sw.getRegistrations?.().then((regs) => {
    for (const r of regs) if (new URL(r.scope).pathname === '/shop/') void r.unregister();
  }).catch(() => undefined);
  // Reload only after the person tapped Reload (the first install also changes the controller).
  let wanted = false;
  let reloading = false;
  sw.addEventListener('controllerchange', () => {
    if (!wanted || reloading) return;
    reloading = true;
    w.location.reload();
  });
  const offer = (reg: ServiceWorkerRegistration) => {
    const waiting = reg.waiting;
    if (!waiting || !sw.controller) return;
    onUpdate(() => {
      wanted = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
    });
  };
  sw.register('sw.js', { scope: './' }).then((reg) => {
    offer(reg);
    reg.addEventListener('updatefound', () => {
      const n = reg.installing;
      n?.addEventListener('statechange', () => {
        if (n.state === 'installed') offer(reg);
      });
    });
    // Look for a new version when the till comes back to the front, at most every 10 minutes.
    let last = Date.now();
    w.document.addEventListener('visibilitychange', () => {
      if (w.document.visibilityState === 'visible' && Date.now() - last > 600_000) {
        last = Date.now();
        void reg.update().catch(() => undefined);
      }
    });
  }).catch(() => undefined);
}
