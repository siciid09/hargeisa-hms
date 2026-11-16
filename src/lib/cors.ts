// CORS for the auth and profile APIs (used by our own web and patient apps).
// Only origins listed in CORS_ALLOWED_ORIGINS (comma-separated) are echoed back;
// there is no wildcard. With nothing configured, no cross-origin access is granted.

const ALLOWED_HEADERS =
  'Content-Type, Authorization, Accept, X-Client, X-Client-Version, X-Organization-Id, X-Facility-Id';
const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';

function normalizeOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'null') return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const origins = new Set<string>();
  for (const item of (raw ?? '').split(',')) {
    const origin = normalizeOrigin(item);
    if (origin) origins.add(origin);
  }
  return origins;
}

export function resolveAllowedOrigin(
  requestOrigin: string | null | undefined,
  rawAllowed: string | undefined = process.env.CORS_ALLOWED_ORIGINS,
): string | null {
  if (!requestOrigin) return null;
  const origin = normalizeOrigin(requestOrigin);
  if (!origin) return null;
  return parseAllowedOrigins(rawAllowed).has(origin) ? origin : null;
}

export function buildCorsHeaders(
  requestOrigin: string | null | undefined,
  rawAllowed: string | undefined = process.env.CORS_ALLOWED_ORIGINS,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    'Access-Control-Allow-Methods': ALLOWED_METHODS,
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  const allowed = resolveAllowedOrigin(requestOrigin, rawAllowed);
  if (allowed) headers['Access-Control-Allow-Origin'] = allowed;
  return headers;
}
