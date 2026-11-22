// Automatic charges from clinical work (BILLING-PROPOSAL.md 2.4, owner decisions 2026-11-22).
// One rule per source, using encounter_charges.source_type/source_id (unique per source, so a
// charge is never created twice):
//   appointment         checked in                         consultation for the clinic (department)
//   queue_entry         walk-in joins OPD / Emergency      consultation for the queue's department
//   lab_order_item      test ordered                       the test
//   imaging_order       imaging ordered                    the study (service code, else modality)
//   procedure           procedure recorded                 the procedure
//   service_request     surgery booked                     the operation
//   medication_request  prescription active               the medicine × quantity prescribed
//   bed_day             each night of a stay               bed-day rate for the ward type
// Prices come from the active USD price list. A service without a price gets a "needs price"
// charge at 0 (decision 5): it is never free by accident, because it cannot be paid or invoiced
// until Billing sets the price. The catalog service is created automatically when missing, so
// Billing only has to fill in prices. Only work on or after the start date (system setting
// billing.auto_charges_since, set on first use) is charged, so history is never billed.
// A cancelled order reverses its charge while still unbilled.
import type { PoolClient } from 'pg';

import { transaction } from '@/lib/database';

type Candidate = {
  patient_id: string; source_type: string; source_id: string; encounter_id: string | null; admission_id: string | null;
  code: string; name: string; category: string; department_id: string | null; quantity: string; description: string;
};

const SINCE_KEY = 'billing.auto_charges_since';
const slug = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'ITEM';

/** Admission (if the visit is a stay) for an encounter. */
const ADMISSION = (encounter: string) => `(SELECT ad.id FROM hms.admissions ad WHERE ad.encounter_id = ${encounter} AND ad.status IN ('admitted', 'discharged') ORDER BY ad.admitted_at DESC LIMIT 1)`;

// $1 org, $2 patient (or null for all), $3 since.
export const CANDIDATES = `
  SELECT a.patient_id, 'appointment' AS source_type, a.id AS source_id, e.id AS encounter_id, ${ADMISSION('e.id')} AS admission_id,
    'CONS-' || coalesce(d.code, 'GENERAL') AS code, 'Consultation · ' || coalesce(d.name, 'General') AS name, 'consultation' AS category, a.department_id,
    '1' AS quantity, 'Consultation · ' || coalesce(d.name, 'General') AS description
  FROM hms.appointments a JOIN hms.facilities f ON f.id = a.facility_id AND f.organization_id = $1
  LEFT JOIN hms.departments d ON d.id = a.department_id
  LEFT JOIN LATERAL (SELECT en.id FROM hms.encounters en WHERE en.appointment_id = a.id ORDER BY en.started_at DESC LIMIT 1) e ON true
  WHERE a.checked_in_at IS NOT NULL AND a.checked_in_at >= $3 AND a.cancelled_at IS NULL AND lower(a.status) <> 'cancelled' AND ($2::uuid IS NULL OR a.patient_id = $2)
UNION ALL
  SELECT qe.patient_id, 'queue_entry', qe.id, qe.encounter_id, ${ADMISSION('qe.encounter_id')},
    'CONS-' || coalesce(d.code, 'GENERAL'), 'Consultation · ' || coalesce(d.name, 'General'), 'consultation', q.department_id, '1', 'Consultation · ' || coalesce(d.name, 'General')
  FROM hms.queue_entries qe JOIN hms.queues q ON q.id = qe.queue_id JOIN hms.facilities f ON f.id = q.facility_id AND f.organization_id = $1
  LEFT JOIN hms.departments d ON d.id = q.department_id
  WHERE q.service_point IN ('opd', 'emergency') AND qe.appointment_id IS NULL AND qe.joined_at >= $3
    AND coalesce(qe.metadata->>'fromEntryId', '') = '' AND qe.status NOT IN ('cancelled') AND ($2::uuid IS NULL OR qe.patient_id = $2)
UNION ALL
  SELECT lo.patient_id, 'lab_order_item', li.id, lo.encounter_id, ${ADMISSION('lo.encounter_id')},
    'LAB-' || coalesce(nullif(t.code, ''), nullif(li.test_code_snapshot, ''), 'TEST'), 'Lab · ' || coalesce(t.name, li.test_name_snapshot, 'test'), 'laboratory', NULL::uuid, '1',
    'Lab · ' || coalesce(t.name, li.test_name_snapshot, 'test')
  FROM hms.lab_order_items li JOIN hms.lab_orders lo ON lo.id = li.lab_order_id JOIN hms.patients p ON p.id = lo.patient_id AND p.organization_id = $1
  LEFT JOIN hms.lab_test_catalog t ON t.id = li.test_id
  WHERE li.created_at >= $3 AND li.status NOT IN ('cancelled', 'rejected') AND lo.status NOT IN ('cancelled') AND ($2::uuid IS NULL OR lo.patient_id = $2)
UNION ALL
  SELECT io.patient_id, 'imaging_order', io.id, io.encounter_id, ${ADMISSION('io.encounter_id')},
    'IMG-' || coalesce(nullif(sr.service_code, ''), upper(coalesce(io.modality, 'STUDY'))), 'Imaging · ' || coalesce(sr.service_name, upper(coalesce(io.modality, 'study')) || coalesce(' ' || io.body_site, '')), 'imaging', NULL::uuid, '1',
    'Imaging · ' || coalesce(sr.service_name, upper(coalesce(io.modality, 'study')) || coalesce(' ' || io.body_site, ''))
  FROM hms.imaging_orders io LEFT JOIN hms.service_requests sr ON sr.id = io.service_request_id
  LEFT JOIN hms.encounters e ON e.id = io.encounter_id
  WHERE io.organization_id = $1 AND coalesce(sr.requested_at, e.started_at) >= $3 AND io.status NOT IN ('cancelled', 'revoked') AND ($2::uuid IS NULL OR io.patient_id = $2)
UNION ALL
  SELECT pr.patient_id, 'procedure', pr.id, pr.encounter_id, ${ADMISSION('pr.encounter_id')},
    'PROC-' || coalesce(nullif(pr.code, ''), '#' || pr.name), 'Procedure · ' || pr.name, 'procedure', NULL::uuid, '1', 'Procedure · ' || pr.name
  FROM hms.procedures pr JOIN hms.patients p ON p.id = pr.patient_id AND p.organization_id = $1 JOIN hms.encounters e ON e.id = pr.encounter_id
  WHERE e.started_at >= $3 AND pr.status NOT IN ('cancelled', 'entered-in-error', 'not-done') AND pr.service_request_id IS NULL AND ($2::uuid IS NULL OR pr.patient_id = $2)
UNION ALL
  SELECT sr.patient_id, 'service_request', sr.id, sr.encounter_id, ${ADMISSION('sr.encounter_id')},
    'SURG-' || coalesce(nullif(sr.service_code, ''), '#' || sr.service_name), 'Surgery · ' || sr.service_name, 'surgery', sr.performer_department_id, '1', 'Surgery · ' || sr.service_name
  FROM hms.service_requests sr JOIN hms.facilities f ON f.id = sr.facility_id AND f.organization_id = $1
  WHERE sr.category = 'surgery' AND sr.requested_at >= $3 AND sr.status NOT IN ('cancelled', 'revoked', 'entered-in-error') AND ($2::uuid IS NULL OR sr.patient_id = $2)
UNION ALL
  SELECT mr.patient_id, 'medication_request', mr.id, mr.encounter_id, ${ADMISSION('mr.encounter_id')},
    'MED-' || coalesce(nullif(m.code, ''), mr.medication_id::text), 'Medicine · ' || coalesce(m.generic_name, m.brand_name, 'medicine') || coalesce(' ' || m.strength, ''), 'pharmacy', NULL::uuid,
    greatest(coalesce(mr.quantity_prescribed, 1), 1)::text, 'Medicine · ' || coalesce(m.generic_name, m.brand_name, 'medicine') || coalesce(' ' || m.strength, '')
  FROM hms.medication_requests mr JOIN hms.patients p ON p.id = mr.patient_id AND p.organization_id = $1 LEFT JOIN hms.medications m ON m.id = mr.medication_id
  WHERE mr.authored_at >= $3 AND mr.intent = 'order' AND mr.status IN ('active', 'completed') AND ($2::uuid IS NULL OR mr.patient_id = $2)
UNION ALL
  -- Bed days: one per night of the stay (the first day is charged at admission), at the rate of the
  -- ward type the patient was in that night. The source id is fixed per admission + date.
  SELECT a.patient_id, 'bed_day', md5(a.id::text || ':' || d.day::text)::uuid, a.encounter_id, a.id,
    'BED-' || upper(coalesce(nullif(w.ward_type, ''), 'GENERAL')), 'Bed day · ' || initcap(coalesce(nullif(w.ward_type, ''), 'general')) || ' ward', 'bed', w.department_id, '1',
    'Bed day ' || to_char(d.day, 'DD Mon YYYY') || coalesce(' · ' || w.name, '')
  FROM hms.admissions a JOIN hms.patients p ON p.id = a.patient_id AND p.organization_id = $1
  CROSS JOIN LATERAL (SELECT g::date AS day FROM generate_series((a.admitted_at AT TIME ZONE 'Africa/Mogadishu')::date,
    greatest((a.admitted_at AT TIME ZONE 'Africa/Mogadishu')::date, coalesce((a.discharged_at AT TIME ZONE 'Africa/Mogadishu')::date, (now() AT TIME ZONE 'Africa/Mogadishu')::date + 1) - 1),
    interval '1 day') AS g) d
  LEFT JOIN LATERAL (SELECT wd.ward_type, wd.name, wd.department_id FROM hms.bed_assignments ba JOIN hms.beds b ON b.id = ba.bed_id JOIN hms.wards wd ON wd.id = b.ward_id
    WHERE ba.admission_id = a.id AND ba.starts_at <= ((d.day + 1)::timestamp AT TIME ZONE 'Africa/Mogadishu') ORDER BY ba.starts_at DESC LIMIT 1) w ON true
  WHERE a.status IN ('admitted', 'discharged') AND a.admitted_at >= $3 AND ($2::uuid IS NULL OR a.patient_id = $2)`;

// Sources that are now cancelled, for reversing still-unbilled automatic charges.
const CANCELLED = `
  SELECT ec.id FROM hms.encounter_charges ec
  WHERE ec.organization_id = $1 AND ($2::uuid IS NULL OR ec.patient_id = $2) AND ec.status = 'unbilled' AND ec.idempotency_key LIKE 'auto:%' AND (
       (ec.source_type = 'appointment' AND EXISTS (SELECT 1 FROM hms.appointments a WHERE a.id = ec.source_id AND (a.cancelled_at IS NOT NULL OR lower(a.status) = 'cancelled')))
    OR (ec.source_type = 'queue_entry' AND EXISTS (SELECT 1 FROM hms.queue_entries q WHERE q.id = ec.source_id AND q.status = 'cancelled'))
    OR (ec.source_type = 'lab_order_item' AND EXISTS (SELECT 1 FROM hms.lab_order_items li JOIN hms.lab_orders lo ON lo.id = li.lab_order_id WHERE li.id = ec.source_id AND (li.status IN ('cancelled', 'rejected') OR lo.status = 'cancelled')))
    OR (ec.source_type = 'imaging_order' AND EXISTS (SELECT 1 FROM hms.imaging_orders io WHERE io.id = ec.source_id AND io.status IN ('cancelled', 'revoked')))
    OR (ec.source_type = 'procedure' AND EXISTS (SELECT 1 FROM hms.procedures pr WHERE pr.id = ec.source_id AND pr.status IN ('cancelled', 'entered-in-error', 'not-done')))
    OR (ec.source_type = 'service_request' AND EXISTS (SELECT 1 FROM hms.service_requests sr WHERE sr.id = ec.source_id AND sr.status IN ('cancelled', 'revoked', 'entered-in-error')))
    OR (ec.source_type = 'medication_request' AND EXISTS (SELECT 1 FROM hms.medication_requests mr WHERE mr.id = ec.source_id AND mr.status IN ('cancelled', 'entered-in-error', 'stopped')))
  )`;

async function since(client: PoolClient, organizationId: string, userId: string | null): Promise<string> {
  const found = await client.query<{ value: string }>(`SELECT setting_value->>'since' AS value FROM hms.system_settings WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2`, [organizationId, SINCE_KEY]);
  if (found.rows[0]?.value) return found.rows[0].value;
  const created = await client.query<{ value: string }>(`INSERT INTO hms.system_settings (organization_id, facility_id, setting_key, setting_value, updated_by_user_id, updated_at)
    SELECT $1, NULL, $2, jsonb_build_object('since', ((now() AT TIME ZONE 'Africa/Mogadishu')::date::timestamp AT TIME ZONE 'Africa/Mogadishu')), $3, now()
    WHERE NOT EXISTS (SELECT 1 FROM hms.system_settings WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2)
    RETURNING setting_value->>'since' AS value`, [organizationId, SINCE_KEY, userId]);
  return created.rows[0]?.value ?? (await client.query<{ value: string }>(`SELECT setting_value->>'since' AS value FROM hms.system_settings WHERE organization_id = $1 AND facility_id IS NULL AND setting_key = $2`, [organizationId, SINCE_KEY])).rows[0].value;
}

async function catalogService(client: PoolClient, organizationId: string, c: Candidate): Promise<string> {
  const code = c.code.startsWith('PROC-#') || c.code.startsWith('SURG-#') ? `${c.code.slice(0, 5)}${slug(c.code.slice(6))}` : c.code.slice(0, 40).toUpperCase();
  const existing = await client.query<{ id: string }>('SELECT id FROM hms.charge_catalog WHERE organization_id = $1 AND code = $2', [organizationId, code]);
  if (existing.rows[0]) return existing.rows[0].id;
  const created = await client.query<{ id: string }>(`INSERT INTO hms.charge_catalog (id, organization_id, code, name, category, department_id, default_price, taxable, active, metadata)
    VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, false, true, jsonb_build_object('autoCreated', true, 'note', 'Created for automatic charges; Billing sets the price.'))
    ON CONFLICT (organization_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id`, [organizationId, code, c.name.slice(0, 160), c.category, c.department_id]);
  return created.rows[0].id;
}

/** Creates missing automatic charges (and reverses cancelled ones) for one patient, or all patients. */
export async function ensureAutoCharges(organizationId: string, patientId: string | null, actor: { userId: string | null; staffId: string | null } = { userId: null, staffId: null }) {
  return transaction(async (client) => {
    const start = await since(client, organizationId, actor.userId);
    const candidates = await client.query<Candidate>(`SELECT s.* FROM (${CANDIDATES}) s
      WHERE NOT EXISTS (SELECT 1 FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.source_type = s.source_type AND ec.source_id = s.source_id)
      LIMIT 200`, [organizationId, patientId, start]);
    let created = 0;
    for (const c of candidates.rows) {
      const serviceId = await catalogService(client, organizationId, c);
      const price = await client.query<{ price: string }>(`SELECT pli.price::text AS price FROM hms.price_list_items pli JOIN hms.price_lists pl ON pl.id = pli.price_list_id AND pl.organization_id = pli.organization_id
        WHERE pli.organization_id = $1 AND pli.charge_id = $2 AND pl.active AND pl.currency = 'USD' AND pl.effective_from <= CURRENT_DATE AND (pl.effective_to IS NULL OR pl.effective_to >= CURRENT_DATE)
        ORDER BY pl.effective_from DESC LIMIT 1`, [organizationId, serviceId]);
      const unit = price.rows[0]?.price ?? '0';
      const needsPrice = !price.rows[0];
      const patient = { patient_id: c.patient_id };
      const inserted = await client.query(`INSERT INTO hms.encounter_charges (organization_id, patient_id, encounter_id, admission_id, charge_id, source_type, source_id, description, quantity, unit_price,
          discount_amount, tax_amount, total_amount, currency, status, created_by, charged_by_user_id, charged_by_staff_id, idempotency_key, needs_price)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::numeric, $10::numeric, 0, 0, round($9::numeric * $10::numeric, 2), 'USD', 'unbilled', $11, $11, $12, $13, $14)
        ON CONFLICT DO NOTHING`, [organizationId, patient.patient_id, c.encounter_id, c.admission_id, serviceId, c.source_type, c.source_id, c.description.slice(0, 250), c.quantity, unit,
        actor.userId, actor.staffId, `auto:${c.source_type}:${c.source_id}`, needsPrice]);
      created += inserted.rowCount ?? 0;
    }
    const cancelled = await client.query<{ id: string }>(CANCELLED, [organizationId, patientId]);
    if (cancelled.rows.length) {
      await client.query(`SELECT set_config('hms.billing_workflow', 'reverse_charge', true)`);
      await client.query(`UPDATE hms.encounter_charges SET status = 'reversed', reversed_at = now(), reversed_by_user_id = $2, reversal_reason = 'Order cancelled (automatic)' WHERE id = ANY($1::uuid[])`,
        [cancelled.rows.map((r) => r.id), actor.userId]);
    }
    return { created, reversed: cancelled.rows.length };
  });
}
