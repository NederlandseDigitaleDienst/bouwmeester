import { askBeforeLeaving } from '@/utils/leaving';

/*
 * Gets a tab onto the version that is live. It asks the server which files the
 * live version consists of and compares them with its own, so it does not
 * depend on the events of the service worker: a page that was loaded while a new
 * worker was being installed never hears of it.
 *
 * It loads again by itself only when nothing can be lost and nobody is in the
 * middle of something. Otherwise `NieuweVersieBanner` offers it.
 */

/** So short after opening nobody has started yet. */
const JUST_OPENED = 30_000;
/** Away for this long is coming back. Shorter may be picking a photo or looking something up. */
const AWAY = 5 * 60_000;
const CHECK_EVERY = 15 * 60_000;
const CHECK_AGAIN_AFTER = 60_000;
const RELOADED_FOR = 'reloaded-for-version';

let outdated: string | null = null;
let touched = false;
let lastCheck = 0;
let hiddenSince: number | null = null;
const listeners = new Set<() => void>();

const page = { reload: () => window.location.reload() };

/** The files an index.html asks for. Their names change with what is in them. */
function filesIn(html: string): string[] {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
}

/** What the server has that this page does not run, or null when it is the same. */
async function newerVersion(): Promise<string | null> {
  // With a query: the service worker answers the plain address from its own copy.
  const response = await fetch('/?versie', { cache: 'no-store', headers: { Accept: 'text/html' } });
  if (!response.ok) return null;
  const live = filesIn(await response.text());
  const here = new Set(
    [...document.querySelectorAll('script[src], link[href]')].map((el) => el.getAttribute('src') ?? el.getAttribute('href')),
  );
  return live.some((file) => !here.has(file)) ? live.join(' ') : null;
}

function nothingToLose(): boolean {
  if (touched) return false;
  // A screen that warns before the tab closes has something to lose as well.
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving);
  return !leaving.defaultPrevented;
}

/** Load the new version, unless that loses something or was tried already. */
export function reloadIfSafe(): boolean {
  if (!outdated || !nothingToLose()) return false;
  try {
    // Once per version: on a bad connection the service worker may give the old one again.
    if (sessionStorage.getItem(RELOADED_FOR) === outdated) return false;
    sessionStorage.setItem(RELOADED_FOR, outdated);
  } catch {
    return false;
  }
  page.reload();
  return true;
}

/** The button: asks first about text in a window that is not saved. */
export function reloadNow(): void {
  askBeforeLeaving(() => page.reload());
}

/** `goodMoment`: nobody is in the middle of something, so loading again disturbs no one. */
export async function checkVersion(goodMoment = performance.now() < JUST_OPENED): Promise<void> {
  lastCheck = Date.now();
  let found: string | null;
  try {
    found = await newerVersion();
  } catch {
    return; // No connection. The next check comes by itself.
  }
  if (found === outdated) {
    if (found && goodMoment) reloadIfSafe();
    return;
  }
  outdated = found;
  if (outdated) {
    // So that the copy for offline use follows too.
    void navigator.serviceWorker?.getRegistration().then((registration) => registration?.update()).catch(() => undefined);
    if (goodMoment && reloadIfSafe()) return;
  }
  listeners.forEach((listener) => listener());
}

export const isOutdated = () => outdated !== null;

export function onOutdatedChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Starts watching. Returns how to stop. */
export function watchVersion(): () => void {
  // What someone shared from another app is gone from its store once it is read.
  if (window.location.pathname === '/share-target') touched = true;
  const touch = () => { touched = true; };
  const check = () => void checkVersion();
  // A file of this version is gone from the server: the page it belongs to cannot open.
  const missingFile = () => void checkVersion(true);
  const visibility = () => {
    if (document.hidden) {
      hiddenSince = Date.now();
      return;
    }
    const back = hiddenSince !== null && Date.now() - hiddenSince >= AWAY;
    hiddenSince = null;
    if (back || Date.now() - lastCheck >= CHECK_AGAIN_AFTER) void checkVersion(back);
  };

  const typed = ['input', 'change', 'drop', 'paste'];
  typed.forEach((name) => document.addEventListener(name, touch, true));
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('vite:preloadError', missingFile);
  navigator.serviceWorker?.addEventListener('controllerchange', check);
  const timer = window.setInterval(check, CHECK_EVERY);
  check();
  return () => {
    typed.forEach((name) => document.removeEventListener(name, touch, true));
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('vite:preloadError', missingFile);
    navigator.serviceWorker?.removeEventListener('controllerchange', check);
    window.clearInterval(timer);
  };
}

/** For the tests. */
export function resetForTest(reload: () => void): void {
  outdated = null;
  touched = false;
  lastCheck = 0;
  hiddenSince = null;
  page.reload = reload;
}
