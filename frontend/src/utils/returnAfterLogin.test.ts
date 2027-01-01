import { afterEach, describe, expect, it } from 'vitest';
import { rememberPage, takeRememberedPage } from './returnAfterLogin';

describe('returnAfterLogin', () => {
  afterEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('gives the page back once', () => {
    window.history.replaceState(null, '', '/leads?lead=1');
    rememberPage();
    expect(takeRememberedPage()).toBe('/leads?lead=1');
    expect(takeRememberedPage()).toBeNull();
  });

  it('forgets an older page when the login starts on the start page', () => {
    window.history.replaceState(null, '', '/tasks');
    rememberPage();
    window.history.replaceState(null, '', '/');
    rememberPage();
    expect(takeRememberedPage()).toBeNull();
  });

  it('never leaves the app, and not after a long time', () => {
    for (const [path, at] of [['//elders.example', Date.now()], ['/tasks', Date.now() - 3_600_000]] as const) {
      sessionStorage.setItem('bm-return-after-login', JSON.stringify({ path, at }));
      expect(takeRememberedPage()).toBeNull();
    }
  });
});
