import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useEffect } from 'react';
import { render, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { queryClient } from '@/queryClient';

/**
 * The first auth check is what decides between the app and a full-screen
 * "Verbindingsfout". A backend that restarts during a deploy, or a laptop that
 * wakes before its Wi-Fi, makes that one request fail for a few seconds, and it
 * used to put the error screen up for good.
 */

const OK_BODY = { authenticated: true, oidc_configured: true, person: null };

function okResponse() {
  return new Response(JSON.stringify(OK_BODY), { status: 200 });
}

let seen: ReturnType<typeof useAuth> | null = null;
const record = (auth: ReturnType<typeof useAuth>) => {
  seen = auth;
};
function Probe() {
  const auth = useAuth();
  useEffect(() => record(auth));
  return null;
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('AuthProvider first status check', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    seen = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits out a short network outage instead of showing the error', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    await flush();
    expect(seen?.loading).toBe(true);
    expect(seen?.error).toBeNull();

    await flush(1_000);
    await flush(2_000);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(seen?.loading).toBe(false);
    expect(seen?.error).toBeNull();
    expect(seen?.authenticated).toBe(true);
  });

  it('rides out a whole backend deploy without showing the error', async () => {
    // A deploy was measured at 37 seconds of 503s.
    let up = false;
    const fetchMock = vi.fn(async () =>
      up ? okResponse() : new Response('', { status: 503 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await flush();
    await flush(37_000);
    expect(seen?.error).toBeNull();
    expect(seen?.loading).toBe(true);

    up = true;
    await flush(15_000);

    expect(seen?.error).toBeNull();
    expect(seen?.authenticated).toBe(true);
  });

  it('treats a 5xx as transient too', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await flush();
    await flush(1_000);

    expect(seen?.error).toBeNull();
    expect(seen?.authenticated).toBe(true);
  });

  it('does not retry a 4xx, which will not change by waiting', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen?.error).toMatch(/400/);
  });

  it('recovers from the error screen on its own once the backend is back', async () => {
    let up = false;
    const fetchMock = vi.fn(async () => {
      if (!up) throw new TypeError('Failed to fetch');
      return okResponse();
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    // Run through the whole backoff: 1 + 2 + 4 + 8 + 15 + 15 seconds.
    await flush();
    await flush(45_000);
    expect(seen?.error).toMatch(/niet bereikbaar/);

    up = true;
    await flush(10_000);

    expect(seen?.error).toBeNull();
    expect(seen?.authenticated).toBe(true);
  });
});

describe('what stays in memory', () => {
  const someone = (sub: string, id: string | null, permissions: string[] = []) => ({
    ...OK_BODY,
    person: { sub, id, email: '', name: sub, permissions },
  });
  const reload = vi.fn();
  let body: object;

  beforeEach(async () => {
    vi.stubGlobal('location', { ...window.location, href: '', reload });
    reload.mockClear();
    queryClient.clear();
    body = someone('a', '1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
    await act(async () => {
      render(
        <AuthProvider>
          <Probe />
        </AuthProvider>,
      );
    });
    queryClient.setQueryData(['tasks'], ['secret']);
  });
  afterEach(() => vi.unstubAllGlobals());

  const becomes = async (next: object) => {
    body = next;
    await act(() => seen!.refreshAuthStatus());
  };

  it('keeps it for the same person, also once the login is linked', async () => {
    await becomes(someone('a', '1'));
    expect(queryClient.getQueryData(['tasks'])).toEqual(['secret']);
    expect(queryClient.getQueryState(['tasks'])?.isInvalidated).toBe(false);
    await becomes(someone('a', null));
    await becomes(someone('a', '1'));
    expect(reload).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(['tasks'])).toEqual(['secret']);
  });

  it('asks for everything again when the rights change', async () => {
    await becomes(someone('a', '1', ['task:read']));
    expect(queryClient.getQueryState(['tasks'])?.isInvalidated).toBe(true);
  });

  it.each([
    ['another login', someone('b', '2')],
    ['another person', someone('a', '2')],
  ])('wipes it and starts over for %s', async (_what, next) => {
    await becomes(next);
    expect(queryClient.getQueryData(['tasks'])).toBeUndefined();
    expect(reload).toHaveBeenCalled();
  });

  it('wipes it when the session has ended elsewhere', async () => {
    await becomes({ authenticated: false, oidc_configured: true, person: null });
    expect(queryClient.getQueryData(['tasks'])).toBeUndefined();
  });

  it('wipes it at logout and takes the page off the screen', async () => {
    await act(async () => seen!.logout());
    expect(queryClient.getQueryData(['tasks'])).toBeUndefined();
    expect(seen?.loading).toBe(true);
  });
});
