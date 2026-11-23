// Patient documents (owner decision 2026-11-17: attached to the patient record,
// permission-controlled). Files live in a private Supabase Storage bucket; the database
// row holds metadata and a SHA-256 checksum.
//   GET  /api/v1/patients/{patientId}/documents             documents.read
//   POST /api/v1/patients/{patientId}/documents (multipart) documents.upload
//   GET  /api/v1/documents/{id}/download                    documents.read  (2-minute signed URL; access audited)
//   POST /api/v1/documents/{id}/actions/retract             documents.update (reason; file kept, hidden from the default list)
// Documents are never edited or hard-deleted through the app.
import { createHash, randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import {
  ALLOWED_DOCUMENT_TYPES,
  DOCUMENT_BUCKET,
  MAX_DOCUMENT_BYTES,
  removeDocumentObject,
  signDocumentUrl,
  sniffDocumentType,
  uploadDocumentObject,
} from '@/lib/document-storage';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { recordAuditEvent, writeAuditEvent } from '@/modules/audit/audit.writer';

import { DOCUMENT_TYPES } from './document-options';

type Auth = { userId: string; organizationId: string };
type Row = { id: string; organization_id: string; patient_id: string | null; encounter_id: string | null; document_type: string; title: string;
  storage_bucket: string | null; storage_path: string; mime_type: string | null; file_size: string | number | null; checksum: string | null; status: string;
  uploaded_by_user_id: string | null; uploaded_at: Date | string; metadata: Record<string, unknown> | null; uploader_name?: string | null };
const iso = (v: Date | string | null) => (v == null ? null : v instanceof Date ? v.toISOString() : v);

function mapDocument(row: Row) {
  return {
    id: row.id, patientId: row.patient_id, encounterId: row.encounter_id, documentType: row.document_type, title: row.title,
    mimeType: row.mime_type, fileSize: row.file_size == null ? null : Number(row.file_size), checksum: row.checksum, status: row.status,
    uploadedAt: iso(row.uploaded_at), uploaderName: row.uploader_name ?? null, originalFileName: (row.metadata?.originalFileName as string | undefined) ?? null,
    retractionReason: (row.metadata?.retractionReason as string | undefined) ?? null,
    imagingStudyId: (row.metadata?.imagingStudyId as string | undefined) ?? null, // M8
  };
}

async function requirePatient(organizationId: string, patientId: string) {
  if (!z.uuid().safeParse(patientId).success) throw new ValidationError('Patient id must be a valid identifier.');
  const r = await query('SELECT 1 FROM hms.patients WHERE id = $1 AND organization_id = $2', [patientId, organizationId]);
  if (!r.rowCount) throw new NotFoundError('Patient was not found in this organization.');
}

/** Safe storage object name: letters, digits, dot, dash, underscore. */
export function safeFileName(name: string) {
  const base = name.split(/[\\/]/).pop() ?? 'document';
  return base.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, '').slice(0, 80) || 'document';
}

export async function listDocuments(organizationId: string, patientId: string, includeRetracted = false, imagingStudyId: string | null = null) {
  await requirePatient(organizationId, patientId);
  const r = await query<Row>(`SELECT d.*, (SELECT NULLIF(concat_ws(' ', s.first_name, s.last_name), '') FROM hms.staff s WHERE s.user_id = d.uploaded_by_user_id AND s.organization_id = d.organization_id LIMIT 1) AS uploader_name
    FROM hms.documents d WHERE d.organization_id = $1 AND d.patient_id = $2 AND ($3::boolean OR d.status = 'active')
      AND ($4::text IS NULL OR d.metadata->>'imagingStudyId' = $4) ORDER BY d.uploaded_at DESC`,
    [organizationId, patientId, includeRetracted, imagingStudyId]);
  return r.rows.map(mapDocument);
}

const uploadFields = z.object({
  documentType: z.enum(DOCUMENT_TYPES),
  title: z.string().trim().min(2, 'Enter a title.').max(200),
  encounterId: z.uuid().nullable().optional(),
  imagingStudyId: z.uuid().nullable().optional(), // M8: file belongs to this radiology study
});

export async function uploadDocument(auth: Auth, patientId: string, form: FormData, now = new Date()) {
  await requirePatient(auth.organizationId, patientId);
  const file = form.get('file');
  if (!(file instanceof File)) throw new ValidationError('Attach a file.');
  if (file.size === 0) throw new ValidationError('The file is empty.');
  if (file.size > MAX_DOCUMENT_BYTES) throw new ValidationError('The file is larger than 20 MB.');
  const fields = uploadFields.safeParse({ documentType: form.get('documentType'), title: form.get('title'), encounterId: form.get('encounterId') || null, imagingStudyId: form.get('imagingStudyId') || null });
  if (!fields.success) throw new ValidationError(fields.error.issues[0]?.message ?? 'Invalid document.', fields.error.issues);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffDocumentType(bytes);
  if (!sniffed || !ALLOWED_DOCUMENT_TYPES[sniffed]) throw new ValidationError('Only PDF, JPEG and PNG files can be attached.');
  if (fields.data.encounterId) {
    const enc = await query('SELECT 1 FROM hms.encounters WHERE id = $1 AND patient_id = $2', [fields.data.encounterId, patientId]);
    if (!enc.rowCount) throw new ValidationError('The encounter does not belong to this patient.');
  }
  if (fields.data.imagingStudyId) {
    const study = await query('SELECT 1 FROM hms.imaging_studies WHERE id = $1 AND patient_id = $2 AND organization_id = $3', [fields.data.imagingStudyId, patientId, auth.organizationId]);
    if (!study.rowCount) throw new ValidationError('The radiology study does not belong to this patient.');
  }
  const uploader = await query<{ id: string }>(`SELECT u.id FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2 WHERE u.auth_user_id = $1 LIMIT 1`, [auth.userId, auth.organizationId]);
  if (!uploader.rows[0]) throw new ForbiddenError('Your account must be linked to organization staff to attach documents.');
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const id = randomUUID();
  const path = `${auth.organizationId}/${patientId}/${id}.${ALLOWED_DOCUMENT_TYPES[sniffed]}`;
  await uploadDocumentObject(path, bytes, sniffed);
  try {
    return await transaction(async (client) => {
      const inserted = await client.query<Row>(`INSERT INTO hms.documents (id, organization_id, patient_id, encounter_id, document_type, title, storage_provider, storage_bucket,
          storage_path, mime_type, file_size, checksum, status, uploaded_by_user_id, uploaded_at, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,'supabase',$7,$8,$9,$10,$11,'active',$12,$13,$14::jsonb) RETURNING *`,
        [id, auth.organizationId, patientId, fields.data.encounterId ?? null, fields.data.documentType, fields.data.title, DOCUMENT_BUCKET, path, sniffed, file.size, checksum,
          uploader.rows[0].id, now.toISOString(), JSON.stringify({ originalFileName: safeFileName(file.name), ...(fields.data.imagingStudyId ? { imagingStudyId: fields.data.imagingStudyId } : {}) })]);
      await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'document.upload', entityType: 'documents', entityId: id,
        patientId, encounterId: fields.data.encounterId ?? undefined, newValues: { documentType: fields.data.documentType, title: fields.data.title, mimeType: sniffed, fileSize: file.size, checksum, imagingStudyId: fields.data.imagingStudyId ?? null } });
      return mapDocument(inserted.rows[0]);
    });
  } catch (error) {
    await removeDocumentObject(path); // keep storage and database consistent
    throw error;
  }
}

async function loadDocument(organizationId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw new ValidationError('Document id must be a valid identifier.');
  const r = await query<Row>('SELECT * FROM hms.documents WHERE id = $1 AND organization_id = $2', [id, organizationId]);
  if (!r.rows[0]) throw new NotFoundError('Document was not found.');
  return r.rows[0];
}

export async function getDownloadUrl(auth: Auth, id: string) {
  const doc = await loadDocument(auth.organizationId, id);
  const ext = ALLOWED_DOCUMENT_TYPES[doc.mime_type ?? ''] ?? 'bin';
  const url = await signDocumentUrl(doc.storage_path, `${safeFileName(doc.title)}.${ext}`);
  await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'document.view', entityType: 'documents', entityId: doc.id,
    patientId: doc.patient_id ?? undefined, encounterId: doc.encounter_id ?? undefined });
  return { url, expiresInSeconds: 120 };
}

const retractSchema = z.object({ reason: z.string().trim().min(3, 'Enter the reason.').max(1000) }).strict();

export async function retractDocument(auth: Auth, id: string, body: unknown, now = new Date()) {
  const parsed = retractSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid request.', parsed.error.issues);
  return transaction(async (client) => {
    const locked = await client.query<Row>('SELECT * FROM hms.documents WHERE id = $1 AND organization_id = $2 FOR UPDATE', [id, auth.organizationId]);
    const doc = locked.rows[0];
    if (!doc) throw new NotFoundError('Document was not found.');
    if (doc.status !== 'active') throw new ConflictError('This document has already been retracted.');
    const metadata = { ...(doc.metadata ?? {}), retractionReason: parsed.data.reason, retractedAt: now.toISOString(), retractedByAuthUserId: auth.userId };
    const updated = await client.query<Row>(`UPDATE hms.documents SET status = 'entered_in_error', metadata = $2::jsonb WHERE id = $1 AND status = 'active' RETURNING *`, [id, JSON.stringify(metadata)]);
    if (!updated.rows[0]) throw new ConflictError('This document was changed by someone else. Reload and try again.');
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'document.retract', entityType: 'documents', entityId: id,
      patientId: doc.patient_id ?? undefined, encounterId: doc.encounter_id ?? undefined, oldValues: { status: 'active' }, newValues: { status: 'entered_in_error' }, reason: parsed.data.reason });
    return mapDocument(updated.rows[0]);
  });
}

// ---- handlers ----------------------------------------------------------------------------
export async function listDocumentsHandler(req: NextRequest, { patientId }: { patientId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.DOCUMENTS.READ);
    const study = req.nextUrl.searchParams.get('imagingStudyId');
    if (study && !z.uuid().safeParse(study).success) throw new ValidationError('imagingStudyId must be a valid identifier.');
    return successResponse(await listDocuments(auth.organizationId, patientId, req.nextUrl.searchParams.get('includeRetracted') === 'true', study || null));
  } catch (error) { return errorResponse(error); }
}
export async function uploadDocumentHandler(req: NextRequest, { patientId }: { patientId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.DOCUMENTS.UPLOAD);
    if (!(req.headers.get('content-type') ?? '').includes('multipart/form-data')) throw new ValidationError('Upload the file as multipart/form-data.');
    const declared = Number(req.headers.get('content-length') ?? 0);
    if (declared > MAX_DOCUMENT_BYTES + 64 * 1024) throw new ValidationError('The file is larger than 20 MB.');
    let form: FormData;
    try { form = await req.formData(); } catch { throw new ValidationError('The upload could not be read.'); }
    return successResponse(await uploadDocument(auth, patientId, form), 201);
  } catch (error) { return errorResponse(error); }
}
export async function downloadDocumentHandler(req: NextRequest, { documentId }: { documentId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.DOCUMENTS.READ);
    return successResponse(await getDownloadUrl(auth, documentId));
  } catch (error) { return errorResponse(error); }
}
export async function retractDocumentHandler(req: NextRequest, { documentId, action }: { documentId: string; action: string }) {
  try {
    if (action !== 'retract') throw new NotFoundError(`Unknown document action '${action}'.`);
    const auth = await requirePermission(req, PERMISSIONS.DOCUMENTS.UPDATE);
    const text = await req.text();
    let body: unknown = {};
    if (text.trim()) { try { body = JSON.parse(text); } catch { throw new ValidationError('Invalid JSON request body.'); } }
    return successResponse(await retractDocument(auth, documentId, body));
  } catch (error) { return errorResponse(error); }
}
