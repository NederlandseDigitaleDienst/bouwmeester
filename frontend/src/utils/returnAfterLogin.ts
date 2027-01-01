/**
 * Logging in leaves the app and always comes back on the start page. Who came
 * in through a link, such as a notification about a lead, goes on to it after.
 */
const KEY = 'bm-return-after-login';
const MAX_AGE_MS = 15 * 60 * 1000;

export function rememberPage(): void {
  const { pathname, search } = window.location;
  if (pathname === '/') {
    sessionStorage.removeItem(KEY);
    return;
  }
  sessionStorage.setItem(KEY, JSON.stringify({ path: pathname + search, at: Date.now() }));
}

/** The remembered page, once; null when there is none or the login took too long. */
export function takeRememberedPage(): string | null {
  const stored = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  if (!stored) return null;
  try {
    const { path, at } = JSON.parse(stored) as { path: string; at: number };
    return Date.now() - at < MAX_AGE_MS && /^\/(?![/\\])/.test(path) ? path : null;
  } catch {
    return null;
  }
}
