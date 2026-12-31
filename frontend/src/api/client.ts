export function getCsrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)bm_csrf=([^;]*)/);
  return match ? match[1] : '';
}

function getBaseUrl(): string {
  // Check runtime config (injected via config.js)
  const config = (window as unknown as Record<string, unknown>).__CONFIG__ as Record<string, string> | undefined;
  if (config?.BACKEND_URL) return config.BACKEND_URL;

  // Check build-time env
  if (import.meta.env.VITE_API_BASE_URL) return import.meta.env.VITE_API_BASE_URL;

  // Auto-detect: if frontend runs on component-1, backend is on component-2
  const host = window.location.hostname;
  if (host.startsWith('component-1.')) {
    return `${window.location.protocol}//component-2.${host.slice('component-1.'.length)}`;
  }
  if (host.startsWith('component-1-')) {
    return `${window.location.protocol}//component-2-${host.slice('component-1-'.length)}`;
  }

  // Vanity domain (e.g. bouwmeester.rijks.app without component-1 prefix):
  // the backend lives at component-2.<domain>
  if (host.endsWith('.rijks.app') && !host.startsWith('component-')) {
    return `${window.location.protocol}//component-2.${host}`;
  }

  // Default: same origin (works with nginx proxy or Vite dev proxy)
  return '';
}

export const BASE_URL = getBaseUrl();

export class ApiError extends Error {
  constructor(
    public status: number,
    public statusText: string,
    public body?: unknown,
  ) {
    super(`API Error ${status}: ${statusText}`);
    this.name = 'ApiError';
  }
}

/** The backend's `detail` message of a failed request, or '' when absent. */
export function errorDetail(error: unknown): string {
  if (error instanceof ApiError && error.body) {
    const body = error.body as Record<string, unknown>;
    if (typeof body.detail === 'string') return body.detail;
  }
  return '';
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let body: unknown;
    const text = await response.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    throw new ApiError(response.status, response.statusText, body);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

function buildUrl(path: string, params?: Record<string, string | number | boolean | undefined>): string {
  const url = new URL(`${BASE_URL}${path}`, window.location.origin);
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.append(key, String(value));
      }
    });
  }
  return url.toString();
}

/** Headers for state-changing requests (includes CSRF token). */
function mutationHeaders(): HeadersInit {
  return { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() };
}

export async function apiGet<T>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const url = buildUrl(path, params);
  // No Content-Type: a GET has no body, and in production the API is on another
  // origin, where that header costs every URL an extra CORS preflight.
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
  });
  return handleResponse<T>(response);
}

/** The most rows a list endpoint gives in one request. */
const PAGE_SIZE = 500;

/**
 * Every row of a list endpoint with `skip` and `limit`. These endpoints cut
 * off at 100 rows without saying so, while the screens filter and count in the
 * browser, so they need all of them.
 */
export async function apiGetAll<T>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const page = await apiGet<T[]>(path, { ...params, skip: rows.length, limit: PAGE_SIZE });
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export async function apiPost<T>(path: string, data?: unknown): Promise<T> {
  const url = buildUrl(path);
  const response = await fetch(url, {
    method: 'POST',
    headers: mutationHeaders(),
    body: data ? JSON.stringify(data) : undefined,
    credentials: 'include',
  });
  return handleResponse<T>(response);
}

export async function apiPut<T>(path: string, data?: unknown): Promise<T> {
  const url = buildUrl(path);
  const response = await fetch(url, {
    method: 'PUT',
    headers: mutationHeaders(),
    body: data ? JSON.stringify(data) : undefined,
    credentials: 'include',
  });
  return handleResponse<T>(response);
}

export async function apiPatch<T>(path: string, data?: unknown): Promise<T> {
  const url = buildUrl(path);
  const response = await fetch(url, {
    method: 'PATCH',
    headers: mutationHeaders(),
    body: data ? JSON.stringify(data) : undefined,
    credentials: 'include',
  });
  return handleResponse<T>(response);
}

export async function apiDelete<T = void>(path: string): Promise<T> {
  const url = buildUrl(path);
  const response = await fetch(url, {
    method: 'DELETE',
    headers: mutationHeaders(),
    credentials: 'include',
  });
  return handleResponse<T>(response);
}
