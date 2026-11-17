// Patient consents (owner decision 2026-11-17): signed by the patient or a guardian, with a
// staff witness.
//   GET  /api/v1/patients/{patientId}/consents          consents.read
//   POST /api/v1/patients/{patientId}/consents          consents.create
//   POST /api/v1/consents/{consentId}/actions/withdraw  consents.withdraw
// Consents are never edited or deleted: a wrong or revoked consent is withdrawn (reason
// kept) and a new one recorded. Each write is audited in the same transaction.
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import { CONSENT_TYPES, SIGNER_RELATIONSHIPS } from './consent-options';

export { CONSENT_TYPES, SIGNER_RELATIONSHIPS };

type Auth = { userId: string; organizationId: string };
type Row = {
  id: string; patient_id: string; encounter_id: string | null; consent_type: string; status: string; granted_by_name: string | null;
  relationship_to_patient: string | null; granted_at: Date | string | null; expires_at: Date | string | null; withdrawn_at: Date | string | null;
  witness_staff_id: string | null; document_id: string | null; notes: string | null; metadata: Record<string, unknown> | null; witness_name?: string | null;
};
const COLUMNS = 'c.id, c.patient_id, c.encounter_id, c.consent_type, c.status, c.granted_by_name, c.relationship_to_patient, c.granted_at, c.expires_at, c.withdrawn_at, c.witness_staff_id, c.document_id, c.notes, c.metadata';
const iso = (value: Date | string | null | undefined) => (value == null ? null : value instanceof Date ? value.toISOString() : value);

/** Effective state: withdrawn beats expired beats granted. */
export function effectiveConsentStatus(row: Pick<Row, 'status' | 'withdrawn_at' | 'expires_at'>, now = new Date()): 'granted' | 'withdrawn' | 'expired' {
  if (row.status === 'withdrawn' || row.withdrawn_at) return 'withdrawn';
  if (row.expires_at && new Date(row.expires_at as string) <= now) return 'expired';
  return 'granted';
}

function mapConsent(row: Row, now = new Date()) {
  return {
    id: row.id, patientId: row.patient_id, encounterId: row.encounter_id, consentType: row.consent_type,
    status: effectiveConsentStatus(row, now), storedStatus: row.status,
    signedByName: row.granted_by_name, signerRelationship: row.relationship_to_patient, signedByPatient: row.relationship_to_patient === 'self',
    grantedAt: iso(row.granted_at), expiresAt: iso(row.expires_at), withdrawnAt: iso(row.withdrawn_at),
    witnessStaffId: row.witness_staff_id, witnessName: row.witness_name ?? null, documentId: row.document_id, notes: row.notes,
    withdrawalReason: (row.metadata?.withdrawalReason as string | undefined) ?? null,
    signerCapacityNote: (row.metadata?.signerCapacityNote as string | undefined) ?? null,
  };
}

async function requirePatient(client: PoolClient | null, organizationId: string, patientId: string) {
  if (!z.uuid().safeParse(patientId).success) throw new ValidationError('Patient id must be a valid identifier.');
  const sql = 'SELECT 1 FROM hms.patients WHERE id = $1 AND organization_id = $2';
  const result = client ? await client.query(sql, [patientId, organizationId]) : await query(sql, [patientId, organizationId]);
  if (!result.rowCount) throw new NotFoundError('Patient was not found in this organization.');
}

export async function listConsents(organizationId: string, patientId: string, now = new Date()) {
  await requirePatient(null, organizationId, patientId);
  const result = await query<Row>(`SELECT ${COLUMNS}, NULLIF(concat_ws(' ', s.first_name, s.last_name), '') AS witness_name
    FROM hms.consents c JOIN hms.patients p ON p.id = c.patient_id
    LEFT JOIN hms.staff s ON s.id = c.witness_staff_id AND s.organization_id = p.organization_id
    WHERE c.patient_id = $1 AND p.organization_id = $2
    ORDER BY c.granted_at DESC NULLS LAST, c.id DESC`, [patientId, organizationId]);
  return result.rows.map((row) => mapConsent(row, now));
}

export const recordConsentSchema = z.object({
  consentType: z.enum(CONSENT_TYPES),
  signedByName: z.string().trim().min(2, 'Enter the name of the person who signed.').max(200),
  signerRelationship: z.enum(SIGNER_RELATIONSHIPS),
  /** Why a guardian signed instead of the patient (e.g. minor, unconscious). Required when not 'self'. */
  signerCapacityNote: z.string().trim().max(500).nullable().optional(),
  witnessStaffId: z.uuid({ message: 'A staff witness is required.' }),
  grantedAt: z.iso.datetime({ offset: true }).optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  encounterId: z.uuid().nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.signerRelationship !== 'self' && !value.signerCapacityNote) {
    ctx.addIssue({ code: 'custom', path: ['signerCapacityNote'], message: 'Explain why a guardian or representative signed instead of the patient.' });
  }
  if (value.expiresAt && value.grantedAt && value.expiresAt <= value.grantedAt) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'The expiry must be after the signing time.' });
  }
});

export async function recordConsent(auth: Auth, patientId: string, body: unknown, now = new Date()) {
  const parsed = recordConsentSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid consent.', parsed.error.issues);
  const data = parsed.data;
  const grantedAt = data.grantedAt ?? now.toISOString();
  if (new Date(grantedAt) > now) throw new ValidationError('The signing time cannot be in the future.');
  if (data.expiresAt && new Date(data.expiresAt) <= new Date(grantedAt)) throw new ValidationError('The expiry must be after the signing time.');
  return transaction(async (client) => {
    await requirePatient(client, auth.organizationId, patientId);
    const witness = await client.query<{ name: string | null }>(`SELECT NULLIF(concat_ws(' ', first_name, last_name), '') AS name FROM hms.staff
      WHERE id = $1 AND organization_id = $2 AND lower(btrim(employment_status)) = 'active'`, [data.witnessStaffId, auth.organizationId]);
    if (!witness.rows[0]) throw new ValidationError('The witness must be an active staff member of this organization.');
    if (data.encounterId) {
      const enc = await client.query('SELECT 1 FROM hms.encounters WHERE id = $1 AND patient_id = $2', [data.encounterId, patientId]);
      if (!enc.rowCount) throw new ValidationError('The encounter does not belong to this patient.');
    }
    const metadata = { signerCapacityNote: data.signerCapacityNote ?? null, recordedAt: now.toISOString(), recordedByAuthUserId: auth.userId };
    const inserted = await client.query<Row>(`
      INSERT INTO hms.consents (patient_id, encounter_id, consent_type, status, granted_by_name, relationship_to_patient, granted_at, expires_at, witness_staff_id, notes, metadata)
      VALUES ($1, $2, $3, 'granted', $4, $5, $6, $7, $8, $9, $10::jsonb)
      RETURNING id, patient_id, encounter_id, consent_type, status, granted_by_name, relationship_to_patient, granted_at, expires_at, withdrawn_at, witness_staff_id, document_id, notes, metadata
    `, [patientId, data.encounterId ?? null, data.consentType, data.signedByName, data.signerRelationship, grantedAt, data.expiresAt ?? null,
      data.witnessStaffId, data.notes ?? null, JSON.stringify(metadata)]);
    const row = { ...inserted.rows[0], witness_name: witness.rows[0].name };
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: 'consent.record', entityType: 'consents', entityId: row.id,
      patientId, encounterId: row.encounter_id ?? undefined,
      newValues: { consentType: row.consent_type, signerRelationship: row.relationship_to_patient, witnessStaffId: row.witness_staff_id },
    });
    return mapConsent(row, now);
  });
}

const withdrawSchema = z.object({ reason: z.string().trim().min(3, 'Enter the reason for withdrawal.').max(1000) }).strict();

export async function withdrawConsent(auth: Auth, consentId: string, body: unknown, now = new Date()) {
  if (!z.uuid().safeParse(consentId).success) throw new ValidationError('Consent id must be a valid identifier.');
  const parsed = withdrawSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid withdrawal.', parsed.error.issues);
  return transaction(async (client) => {
    const locked = await client.query<Row>(`SELECT ${COLUMNS} FROM hms.consents c JOIN hms.patients p ON p.id = c.patient_id
      WHERE c.id = $1 AND p.organization_id = $2 FOR UPDATE OF c`, [consentId, auth.organizationId]);
    const current = locked.rows[0];
    if (!current) throw new NotFoundError('Consent was not found.');
    if (effectiveConsentStatus(current, now) === 'withdrawn') throw new ConflictError('This consent has already been withdrawn.');
    const metadata = { ...(current.metadata ?? {}), withdrawalReason: parsed.data.reason, withdrawnByAuthUserId: auth.userId };
    const updated = await client.query<Row>(`UPDATE hms.consents c SET status = 'withdrawn', withdrawn_at = $2, metadata = $3::jsonb
      WHERE c.id = $1 AND c.withdrawn_at IS NULL RETURNING ${COLUMNS.replaceAll('c.', '')}`, [consentId, now.toISOString(), JSON.stringify(metadata)]);
    const row = updated.rows[0];
    if (!row) throw new ConflictError('This consent was changed by someone else. Reload and try again.');
    await writeAuditEvent(client, {
      organizationId: auth.organizationId, authUserId: auth.userId, action: 'consent.withdraw', entityType: 'consents', entityId: consentId,
      patientId: row.patient_id, encounterId: row.encounter_id ?? undefined,
      oldValues: { status: effectiveConsentStatus(current, now) }, newValues: { status: 'withdrawn' }, reason: parsed.data.reason,
    });
    return mapConsent(row, now);
  });
}

async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function listConsentsHandler(req: NextRequest, { patientId }: { patientId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.CONSENTS.READ);
    return successResponse(await listConsents(auth.organizationId, patientId));
  } catch (error) { return errorResponse(error); }
}

export async function recordConsentHandler(req: NextRequest, { patientId }: { patientId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.CONSENTS.CREATE);
    return successResponse(await recordConsent(auth, patientId, await readBody(req)), 201);
  } catch (error) { return errorResponse(error); }
}

export async function withdrawConsentHandler(req: NextRequest, { consentId, action }: { consentId: string; action: string }) {
  try {
    if (action !== 'withdraw') throw new NotFoundError(`Unknown consent action '${action}'.`);
    const auth = await requirePermission(req, PERMISSIONS.CONSENTS.WITHDRAW);
    return successResponse(await withdrawConsent(auth, consentId, await readBody(req)));
  } catch (error) { return errorResponse(error); }
}
