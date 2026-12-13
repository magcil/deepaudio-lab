import keycloak from '../auth/keycloak'

export const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000';

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** The backend's human-readable `detail` string from an ApiError, or `fallback`. */
export function errorDetail(err: unknown, fallback: string): string {
  if (!(err instanceof ApiError)) return fallback
  try {
    const body = JSON.parse(err.message)
    return typeof body?.detail === 'string' ? body.detail : fallback
  } catch {
    return fallback
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  await keycloak.updateToken(30)
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${keycloak.token}`,
  }
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'GET',
    headers: await authHeaders(),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new ApiError(response.status, error || `HTTP ${response.status}`);
  }

  return response.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new ApiError(response.status, error || `HTTP ${response.status}`);
  }

  return response.json() as Promise<T>;
}

async function patch(path: string): Promise<void> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'PATCH',
    headers: await authHeaders(),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new ApiError(response.status, error || `HTTP ${response.status}`);
  }
}

async function del(path: string): Promise<void> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new ApiError(response.status, error || `HTTP ${response.status}`);
  }
}

/**
 * Opens a long-lived streaming GET, e.g. Server-Sent Events. Uses fetch rather
 * than EventSource so the Bearer token goes in the Authorization header (and is
 * refreshed first) instead of leaking into URLs and access logs.
 * The caller reads `response.body` and aborts via `signal`.
 */
async function stream(path: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'GET',
    headers: { ...(await authHeaders()), Accept: 'text/event-stream' },
    cache: 'no-store',
    signal,
  });

  if (!response.ok || !response.body) {
    const error = await response.text();
    throw new ApiError(response.status, error || `HTTP ${response.status}`);
  }

  return response;
}

const client = {
  get,
  post,
  patch,
  delete: del,
  stream,
};

export default client;
