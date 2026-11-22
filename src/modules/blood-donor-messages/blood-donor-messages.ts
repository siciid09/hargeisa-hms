// Blood donor contact consent and message outbox (backlog 2026-11-21 item 9, migration
// 20261124_blood_donor_messages).
//   POST /api/v1/blood-donors/{donorId}/contact-consent      blood_donors.update   { consent }
//   GET  /api/v1/blood-donor-messages[?status=]              blood_donors.read
//   POST /api/v1/blood-donor-messages                        blood_donors.update   appeal { aboGroup, rhesus?, body?, preview? }
//   POST /api/v1/blood-donor-messages/{messageId}/cancel     blood_donors.update
// Thank-you messages are queued automatically when a transfusion is completed (see
// queueThankYouForTransfusion, called from the blood workflow in the same transaction).
// No SMS/push provider is connected (owner: decide later): messages stay "queued".
import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query, transaction } from '@/lib/database';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import { ABO_GROUPS, MESSAGE_MAX, ageInYears, appealText, bloodGroupLabel, thankYouText } from './donor-message-text';

type Auth = { userId: string; organizationId: string };
const uuid = z.uuid();

async function appUserId(client: PoolClient, auth: Auth) {
  const row = await client.query<{ id: string }>('SELECT id FROM hms.app_users WHERE auth_user_id = $1', [auth.userId]);
  return row.rows[0]?.id ?? null;
}

// ---- consent -----------------------------------------------------------------------------
export async function setContactConsent(auth: Auth, donorId: string, body: unknown) {
  if (!uuid.safeParse(donorId).success) throw new ValidationError('Donor id must be a valid identifier.');
  const parsed = z.object({ consent: z.boolean() }).strict().safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError('Send { "consent": true } or { "consent": false }.');
  return transaction(async (client) => {
    const donor = (await client.query<{ id: string; phone: string | null; contact_consent: boolean }>(
      'SELECT id, phone, contact_consent FROM hms.blood_donors WHERE id = $1 AND organization_id = $2 FOR UPDATE', [donorId, auth.organizationId])).rows[0];
    if (!donor) throw new NotFoundError('Donor was not found.');
    if (parsed.data.consent && !donor.phone?.trim()) throw new ValidationError('Add the donor\'s phone number before recording SMS consent.');
    const user = await appUserId(client, auth);
    await client.query(`UPDATE hms.blood_donors SET contact_consent = $2, contact_consent_channel = CASE WHEN $2 THEN 'sms' ELSE NULL END,
      contact_consent_at = now(), contact_consent_by_user_id = $3, updated_at = now(), version = version + 1 WHERE id = $1`, [donorId, parsed.data.consent, user]);
    // Withdrawing consent cancels anything not yet sent.
    if (!parsed.data.consent) await client.query("UPDATE hms.blood_donor_messages SET status = 'cancelled', cancelled_at = now() WHERE donor_id = $1 AND status = 'queued'", [donorId]);
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: parsed.data.consent ? 'blood_donor.contact_consent_given' : 'blood_donor.contact_consent_withdrawn',
      entityType: 'blood_donors', entityId: donorId, oldValues: { contactConsent: donor.contact_consent }, newValues: { contactConsent: parsed.data.consent, channel: parsed.data.consent ? 'sms' : null } });
    return { id: donorId, contactConsent: parsed.data.consent };
  });
}

// ---- appeals -----------------------------------------------------------------------------
const appealSchema = z.object({
  aboGroup: z.enum(ABO_GROUPS),
  rhesus: z.enum(['positive', 'negative']).nullable().optional(),
  body: z.string().trim().min(5).max(MESSAGE_MAX).optional(),
  preview: z.boolean().optional(),
}).strict();

async function organizationName(client: { query: PoolClient['query'] } | null, organizationId: string) {
  const sql = 'SELECT name FROM hms.organizations WHERE id = $1';
  const result = client ? await client.query<{ name: string }>(sql, [organizationId]) : await query<{ name: string }>(sql, [organizationId]);
  return result.rows[0]?.name ?? 'The hospital';
}

const RECIPIENTS_SQL = `
  SELECT d.id, d.phone FROM hms.blood_donors d
  -- The donor's group comes from the latest verified ABO/Rh result (falls back to the donor record).
  LEFT JOIN LATERAL (SELECT g.abo_group, g.rh_d FROM hms.blood_grouping_results g
    WHERE g.donor_id = d.id AND g.verification_state = 'verified' ORDER BY g.verified_at DESC LIMIT 1) g ON true
  WHERE d.organization_id = $1 AND d.contact_consent AND NULLIF(btrim(d.phone), '') IS NOT NULL
    AND upper(coalesce(g.abo_group, d.blood_group)) = $2
    AND ($3::text IS NULL OR coalesce(CASE WHEN g.rh_d IS TRUE THEN 'positive' WHEN g.rh_d IS FALSE THEN 'negative' END, lower(d.rhesus_factor)) = $3)
    AND lower(coalesce(d.eligibility_status, '')) = 'eligible'
    -- Not someone who received an appeal in the last 7 days.
    AND NOT EXISTS (SELECT 1 FROM hms.blood_donor_messages m WHERE m.donor_id = d.id AND m.message_type = 'blood_needed'
      AND m.status IN ('queued', 'sent') AND m.created_at > now() - interval '7 days')`;

export async function queueAppeal(auth: Auth, body: unknown) {
  const parsed = appealSchema.safeParse(body ?? {});
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Choose the blood type needed.', parsed.error.issues);
  const { aboGroup, rhesus, preview } = parsed.data;
  return transaction(async (client) => {
    const text = parsed.data.body ?? appealText(await organizationName(client, auth.organizationId), aboGroup, rhesus);
    const recipients = await client.query<{ id: string; phone: string }>(RECIPIENTS_SQL, [auth.organizationId, aboGroup, rhesus ?? null]);
    if (preview) return { preview: true, bloodGroup: bloodGroupLabel(aboGroup, rhesus), recipients: recipients.rowCount ?? 0, body: text };
    if (!recipients.rowCount) throw new ConflictError(`No eligible ${bloodGroupLabel(aboGroup, rhesus)} donors have agreed to SMS contact (or all were contacted in the last 7 days).`);
    const appealId = randomUUID();
    const user = await appUserId(client, auth);
    for (const donor of recipients.rows) {
      await client.query(`INSERT INTO hms.blood_donor_messages (organization_id, donor_id, message_type, recipient_phone, body, appeal_id, created_by_user_id)
        VALUES ($1, $2, 'blood_needed', $3, $4, $5, $6)`, [auth.organizationId, donor.id, donor.phone.trim(), text, appealId, user]);
    }
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'blood_donor.appeal_queued',
      entityType: 'blood_donor_messages', entityId: appealId, newValues: { bloodGroup: bloodGroupLabel(aboGroup, rhesus), recipients: recipients.rowCount } });
    return { preview: false, appealId, bloodGroup: bloodGroupLabel(aboGroup, rhesus), queued: recipients.rowCount, body: text };
  });
}

// ---- thank-you (called by the blood workflow when a transfusion completes) -----------------
export async function queueThankYouForTransfusion(client: PoolClient, input: { organizationId: string; facilityId: string; transfusionId: string; createdByUserId: string | null }) {
  const found = await client.query<{ unit_id: string; donor_id: string; phone: string; date_of_birth: string | null; sex_at_birth: string | null }>(`
    SELECT u.id AS unit_id, d.id AS donor_id, btrim(d.phone) AS phone, to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, p.sex_at_birth
    FROM hms.blood_transfusions t
    JOIN hms.blood_units u ON u.id = t.blood_unit_id
    JOIN hms.blood_donations dn ON dn.id = u.donation_id
    JOIN hms.blood_donors d ON d.id = dn.donor_id
    LEFT JOIN hms.patients p ON p.id = t.patient_id
    WHERE t.id = $1 AND t.organization_id = $2 AND d.contact_consent AND NULLIF(btrim(d.phone), '') IS NOT NULL`, [input.transfusionId, input.organizationId]);
  const row = found.rows[0];
  if (!row) return null; // no donor link, or the donor has not agreed to be contacted
  const text = thankYouText(await organizationName(client, input.organizationId), { age: ageInYears(row.date_of_birth), sex: row.sex_at_birth });
  const inserted = await client.query<{ id: string }>(`INSERT INTO hms.blood_donor_messages
      (organization_id, facility_id, donor_id, message_type, recipient_phone, body, related_unit_id, created_by_user_id)
    VALUES ($1, $2, $3, 'thank_you', $4, $5, $6, $7)
    ON CONFLICT (donor_id, related_unit_id) WHERE message_type = 'thank_you' DO NOTHING RETURNING id`,
  [input.organizationId, input.facilityId, row.donor_id, row.phone, text, row.unit_id, input.createdByUserId]);
  return inserted.rows[0]?.id ?? null;
}

// ---- outbox --------------------------------------------------------------------------------
export async function listMessages(organizationId: string, status: string | null) {
  if (status && !['queued', 'sent', 'failed', 'cancelled'].includes(status)) throw new ValidationError('Unknown status.');
  const result = await query<Record<string, unknown>>(`
    SELECT m.id, m.message_type AS "messageType", m.status, m.recipient_phone AS "recipientPhone", m.body, m.created_at AS "createdAt",
      m.sent_at AS "sentAt", m.cancelled_at AS "cancelledAt", d.full_name AS "donorName", d.donor_number AS "donorNumber",
      upper(coalesce(d.blood_group, '')) AS "bloodGroup", d.rhesus_factor AS "rhesus"
    FROM hms.blood_donor_messages m JOIN hms.blood_donors d ON d.id = m.donor_id
    WHERE m.organization_id = $1 AND ($2::text IS NULL OR m.status = $2)
    ORDER BY m.created_at DESC LIMIT 200`, [organizationId, status]);
  const counts = await query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM hms.blood_donor_messages WHERE organization_id = $1 GROUP BY status', [organizationId]);
  return { messages: result.rows, counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])) };
}

export async function cancelMessage(auth: Auth, messageId: string) {
  if (!uuid.safeParse(messageId).success) throw new ValidationError('Message id must be a valid identifier.');
  return transaction(async (client) => {
    const updated = await client.query<{ id: string }>(`UPDATE hms.blood_donor_messages SET status = 'cancelled', cancelled_at = now()
      WHERE id = $1 AND organization_id = $2 AND status = 'queued' RETURNING id`, [messageId, auth.organizationId]);
    if (!updated.rows[0]) throw new ConflictError('Only a queued message can be cancelled.');
    await writeAuditEvent(client, { organizationId: auth.organizationId, authUserId: auth.userId, action: 'blood_donor.message_cancelled', entityType: 'blood_donor_messages', entityId: messageId });
    return { id: messageId, status: 'cancelled' };
  });
}

// ---- handlers ------------------------------------------------------------------------------
async function readBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new ValidationError('Invalid JSON request body.'); }
}

export async function consentHandler(req: NextRequest, donorId: string) {
  try { const auth = await requirePermission(req, PERMISSIONS.BLOOD_DONORS.UPDATE); return successResponse(await setContactConsent(auth, donorId, await readBody(req))); }
  catch (error) { return errorResponse(error); }
}
export async function messagesHandler(req: NextRequest) {
  try {
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.BLOOD_DONORS.READ);
      return successResponse(await listMessages(auth.organizationId, req.nextUrl.searchParams.get('status')));
    }
    const auth = await requirePermission(req, PERMISSIONS.BLOOD_DONORS.UPDATE);
    const body = await readBody(req);
    const result = await queueAppeal(auth, body);
    return successResponse(result, result.preview ? 200 : 201);
  } catch (error) { return errorResponse(error); }
}
export async function cancelHandler(req: NextRequest, messageId: string) {
  try { const auth = await requirePermission(req, PERMISSIONS.BLOOD_DONORS.UPDATE); return successResponse(await cancelMessage(auth, messageId)); }
  catch (error) { return errorResponse(error); }
}
