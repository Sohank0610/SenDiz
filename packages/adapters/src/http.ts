import { AdapterError } from './types';

/** Map an HTTP failure to an AdapterError kind the worker understands. */
export function classifyStatus(status: number, body: string, retryAfter: string | null, platform: string): AdapterError {
  const snippet = body.slice(0, 300);
  if (status === 429) {
    const secs = Number(retryAfter);
    return new AdapterError('rate_limited', 'RATE_LIMITED', `${platform} rate limit reached`, Number.isFinite(secs) && secs > 0 ? secs : 60, status);
  }
  if (status === 401) return new AdapterError('auth', 'TOKEN_INVALID', `${platform} rejected the access token. Reconnect the channel.`, undefined, status);
  if (status === 403) return new AdapterError('permanent', 'FORBIDDEN', `${platform} refused the request: ${snippet}`, undefined, status);
  if (status >= 500 || status === 408) return new AdapterError('transient', `HTTP_${status}`, `${platform} is temporarily unavailable (${status})`, undefined, status);
  return new AdapterError('permanent', `HTTP_${status}`, `${platform} rejected the post: ${snippet}`, undefined, status);
}

export interface JsonRequest {
  method?: string;
  headers?: Record<string, string>;
  json?: unknown;
  body?: BodyInit;
  timeoutMs?: number;
}

export interface JsonResponse<T> {
  data: T;
  headers: Headers;
  status: number;
}

/** fetch + timeout + error classification. Never logs headers (they carry tokens). */
export async function request<T = unknown>(
  fetchImpl: typeof fetch,
  platform: string,
  url: string,
  init: JsonRequest = {},
): Promise<JsonResponse<T>> {
  const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
  let body = init.body;
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: init.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    });
  } catch (e) {
    throw new AdapterError('transient', 'NETWORK', `${platform} could not be reached: ${(e as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw classifyStatus(res.status, text, res.headers.get('retry-after'), platform);
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { data: data as T, headers: res.headers, status: res.status };
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export function str(v: unknown, what: string): string {
  if (typeof v !== 'string' || !v) throw new AdapterError('auth', 'CREDENTIALS_MISSING', `Missing ${what}. Reconnect the channel.`);
  return v;
}
