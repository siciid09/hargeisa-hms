// Server-only Supabase Storage client for patient documents (private bucket).
// Uses the service-role key, which must never reach the browser; files are served only
// through short-lived signed URLs issued after a permission check.

export const DOCUMENT_BUCKET = process.env.PATIENT_DOCUMENTS_BUCKET?.trim() || 'patient-documents';
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
export const ALLOWED_DOCUMENT_TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
export const SIGNED_URL_SECONDS = 120;

function config() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error('Document storage is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  return { url: url.replace(/\/+$/, ''), key };
}
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** Magic-number check so a renamed file cannot pass as a PDF or image. */
export function sniffDocumentType(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  return null;
}

export async function uploadDocumentObject(path: string, bytes: Uint8Array, contentType: string) {
  const { url, key } = config();
  const response = await fetch(`${url}/storage/v1/object/${DOCUMENT_BUCKET}/${encodePath(path)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': contentType, 'x-upsert': 'false', 'cache-control': 'private, max-age=0' },
    body: new Blob([new Uint8Array(bytes)], { type: contentType }),
  });
  if (!response.ok) throw new Error(`Storage upload failed (${response.status}).`);
}

export async function removeDocumentObject(path: string) {
  const { url, key } = config();
  await fetch(`${url}/storage/v1/object/${DOCUMENT_BUCKET}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [path] }),
  }).catch(() => undefined);
}

export async function signDocumentUrl(path: string, downloadName: string) {
  const { url, key } = config();
  const response = await fetch(`${url}/storage/v1/object/sign/${DOCUMENT_BUCKET}/${encodePath(path)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS }),
  });
  if (!response.ok) throw new Error(`Storage signing failed (${response.status}).`);
  const body = await response.json() as { signedURL?: string; signedUrl?: string };
  const signed = body.signedURL ?? body.signedUrl;
  if (!signed) throw new Error('Storage returned no signed URL.');
  const absolute = signed.startsWith('http') ? signed : `${url}/storage/v1${signed.startsWith('/') ? '' : '/'}${signed}`;
  return `${absolute}${absolute.includes('?') ? '&' : '?'}download=${encodeURIComponent(downloadName)}`;
}
