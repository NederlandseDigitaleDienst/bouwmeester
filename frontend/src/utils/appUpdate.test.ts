import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkVersion, isOutdated, reloadIfSafe, reloadNow, resetForTest, watchVersion } from './appUpdate';
import { guardLeaving } from './leaving';

const html = (file: string) => `<script type="module" crossorigin src="/assets/${file}"></script>`;
const live = (file: string, status = 200) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(html(file), { status })));

const reload = vi.fn();
let stop: () => void = () => undefined;
let hidden = false;

const show = (isHidden: boolean) => {
  hidden = isHidden;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  reload.mockClear();
  resetForTest(reload);
  sessionStorage.clear();
  document.head.innerHTML = '<link rel="stylesheet" href="/assets/index-a.js">';
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  hidden = false;
});
afterEach(() => {
  stop();
  stop = () => undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('does nothing when this is the live version', async () => {
  live('index-a.js');
  await checkVersion(true);
  expect(isOutdated()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});

it('loads the new version at a good moment, and once per version', async () => {
  live('index-b.js');
  await checkVersion(true);
  expect(reload).toHaveBeenCalledOnce();
  await checkVersion(true);
  expect(reload).toHaveBeenCalledOnce();
  live('index-c.js');
  await checkVersion(true);
  expect(reload).toHaveBeenCalledTimes(2);
});

it('only says so while someone is busy, and waits for the next page', async () => {
  live('index-b.js');
  await checkVersion(false);
  expect(isOutdated()).toBe(true);
  expect(reload).not.toHaveBeenCalled();
  expect(reloadIfSafe()).toBe(true);
});

it('never loads again by itself after something was typed', async () => {
  live('index-a.js');
  stop = watchVersion();
  document.body.innerHTML = '<textarea></textarea>';
  document.querySelector('textarea')!.dispatchEvent(new Event('input', { bubbles: true }));
  live('index-b.js');
  await checkVersion(true);
  expect(isOutdated()).toBe(true);
  expect(reloadIfSafe()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});

it('leaves a screen alone that warns before the tab closes', async () => {
  const warn = (e: Event) => e.preventDefault();
  window.addEventListener('beforeunload', warn);
  live('index-b.js');
  await checkVersion(true);
  window.removeEventListener('beforeunload', warn);
  expect(reload).not.toHaveBeenCalled();
});

it('loads again for who comes back after a while, not for who was away for a moment', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  live('index-b.js');
  show(true);
  stop = watchVersion();
  // The check at the start, as if the page has been open for long.
  reload.mockClear();
  sessionStorage.clear();
  vi.setSystemTime(Date.now() + 2 * 60_000);
  vi.spyOn(performance, 'now').mockReturnValue(10 * 60_000);
  show(false);
  await vi.waitFor(() => expect(isOutdated()).toBe(true));
  sessionStorage.clear();
  reload.mockClear();
  show(true);
  vi.setSystemTime(Date.now() + 6 * 60_000);
  show(false);
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
});

it('ignores a server that is restarting or cannot be reached', async () => {
  live('index-b.js', 502);
  await checkVersion(true);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  await checkVersion(true);
  expect(isOutdated()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});

it('asks about unsaved text before the button loads the new version', () => {
  let goOn: () => void = () => undefined;
  const release = guardLeaving((next) => { goOn = next; });
  reloadNow();
  expect(reload).not.toHaveBeenCalled();
  goOn();
  expect(reload).toHaveBeenCalledOnce();
  release();
});
