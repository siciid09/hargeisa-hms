type ApiEnvelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type Session = { accessToken?: string | null; refreshToken?: string | null };
const pendingKeys = new Map<string, string>();

function fallbackKey() { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; }

export async function equipmentRequest<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const mutating = Boolean(init.method && init.method !== 'GET');
  const signature = `${init.method ?? 'GET'}:${path}:${typeof init.body === 'string' ? init.body : ''}`;
  if (mutating && !headers.has('Idempotency-Key')) {
    let key = pendingKeys.get(signature);
    if (!key) { key = globalThis.crypto?.randomUUID?.() ?? fallbackKey(); pendingKeys.set(signature, key); }
    headers.set('Idempotency-Key', key);
  }
  let response = await fetch(path, { ...init, headers, cache: 'no-store' });
  if (response.status === 401 && typeof window !== 'undefined') {
    let session: Session | null = null;
    try { session = JSON.parse(sessionStorage.getItem('hms-session') ?? 'null') as Session | null; } catch { session = null; }
    if (session?.refreshToken) {
      const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }), cache: 'no-store' });
      const refreshed = await refresh.json() as ApiEnvelope<Session>;
      if (refresh.ok && refreshed.success && refreshed.data?.accessToken) {
        const next = { ...session, ...refreshed.data, refreshToken: refreshed.data.refreshToken || session.refreshToken };
        sessionStorage.setItem('hms-session', JSON.stringify(next));
        headers.set('Authorization', `Bearer ${next.accessToken}`);
        response = await fetch(path, { ...init, headers, cache: 'no-store' });
      }
    }
  }
  let envelope: ApiEnvelope<T>;
  try { envelope = await response.json() as ApiEnvelope<T>; }
  catch { throw new Error('Equipment service returned an unreadable response.'); }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error?.message || (response.status === 403 ? 'Your role cannot perform this Equipment action.' : 'The Equipment request could not be completed.'));
  }
  if (mutating) pendingKeys.delete(signature);
  return envelope.data;
}
