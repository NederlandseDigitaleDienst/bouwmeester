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
    // Screens show this text when they have nothing better, so it is a sentence
    // for a person. The status stays in it for whoever gets the question.
    super(bodyDetail(body) || `Er ging iets mis bij de server (fout ${status}).`);
    this.name = 'ApiError';
  }
}

function bodyDetail(body: unknown): string {
  const detail = (body as Record<string, unknown> | null | undefined)?.detail;
  return typeof detail === 'string' ? detail : '';
}

/** The backend's `detail` message of a failed request, or '' when absent. */
export function errorDetail(error: unknown): string {
  return error instanceof ApiError ? bodyDetail(error.body) : '';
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

const PAGES_AT_ONCE = 3;

/**
 * Every row of a list endpoint with `skip` and `limit`. These endpoints cut
 * off at 100 rows without saying so, while the screens filter and count in the
 * browser, so they need all of them.
 */
export async function apiGetAll<T>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T[]> {
  const getPage = (page: number) => apiGet<T[]>(path, { ...params, skip: page * PAGE_SIZE, limit: PAGE_SIZE });
  const rows = await getPage(0);
  if (rows.length < PAGE_SIZE) return rows;
  // There is more, but not how much: ask for a few pages at the same time.
  for (let next = 1; ; next += PAGES_AT_ONCE) {
    const pages = await Promise.all(Array.from({ length: PAGES_AT_ONCE }, (_, i) => getPage(next + i)));
    rows.push(...pages.flat());
    if (pages.some((page) => page.length < PAGE_SIZE)) return rows;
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

/** A file or form as multipart; the browser sets the Content-Type itself. */
export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  const response = await fetch(buildUrl(path), {
    method: 'POST',
    headers: { 'X-CSRF-Token': getCsrfToken() },
    body: formData,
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
