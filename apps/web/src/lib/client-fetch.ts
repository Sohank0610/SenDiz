/** JSON POST helper for the auth route handlers; surfaces 429 Retry-After to the UI. */
export async function postJson<T = { ok: true }>(url: string, body: unknown, method = 'POST') {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; retryAfter?: number };
  if (res.status === 429) {
    const mins = Math.ceil(Number(res.headers.get('Retry-After') ?? data.retryAfter ?? 60) / 60);
    return { ok: false as const, error: `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` };
  }
  if (!res.ok) return { ok: false as const, error: data.error ?? 'Something went wrong.', data };
  return { ok: true as const, data };
}
