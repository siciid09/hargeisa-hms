// Billable clinical work for one patient, so staff choose "what is being billed" from a list
// instead of typing a source type and record ID.
//   GET /api/v1/billing/charges/sources?patientId=&encounterId=   billing.charges.read
// Each branch mirrors the eligibility rule in billing.service.ts sourceBelongs(); items that
// already have an active charge are left out.
import { z } from 'zod';

import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';

export const BILLABLE_SOURCE_TYPES = ['encounter', 'admission', 'appointment', 'procedure', 'service_request', 'pharmacy_dispense', 'lab_order_item', 'imaging_study'] as const;

/** One SELECT per source type: (source_type, source_id, encounter_id, label, occurred_at). $1 org, $2 patient, $3 encounter|null. */
export const SOURCE_SQL: Record<(typeof BILLABLE_SOURCE_TYPES)[number], string> = {
  encounter: `SELECT 'encounter', e.id, e.id, concat('Visit ', e.encounter_number, ' · ', initcap(replace(coalesce(e.encounter_type, ''), '_', ' '))), coalesce(e.ended_at, e.started_at)
    FROM hms.encounters e JOIN hms.facilities f ON f.id = e.facility_id
    WHERE f.organization_id = $1 AND e.patient_id = $2 AND e.status = 'completed' AND ($3::uuid IS NULL OR e.id = $3)`,
  admission: `SELECT 'admission', a.id, a.encounter_id, concat('Admission ', a.admission_number), coalesce(a.discharged_at, a.admitted_at)
    FROM hms.admissions a JOIN hms.encounters e ON e.id = a.encounter_id JOIN hms.facilities f ON f.id = e.facility_id
    WHERE f.organization_id = $1 AND a.patient_id = $2 AND a.status IN ('admitted', 'discharged') AND ($3::uuid IS NULL OR a.encounter_id = $3)`,
  appointment: `SELECT 'appointment', a.id, e.id, concat('Appointment · ', initcap(replace(coalesce(a.appointment_type, 'visit'), '_', ' '))), a.scheduled_start
    FROM hms.appointments a JOIN hms.encounters e ON e.appointment_id = a.id JOIN hms.facilities f ON f.id = a.facility_id
    WHERE f.organization_id = $1 AND a.patient_id = $2 AND e.status = 'completed' AND ($3::uuid IS NULL OR e.id = $3)`,
  procedure: `SELECT 'procedure', pr.id, pr.encounter_id, concat('Procedure · ', pr.name), pr.performed_start
    FROM hms.procedures pr JOIN hms.encounters e ON e.id = pr.encounter_id JOIN hms.facilities f ON f.id = e.facility_id
    WHERE f.organization_id = $1 AND pr.patient_id = $2 AND pr.status = 'completed' AND ($3::uuid IS NULL OR pr.encounter_id = $3)`,
  service_request: `SELECT 'service_request', sr.id, sr.encounter_id, concat(sr.request_number, ' · ', sr.service_name), coalesce(sr.completed_at, sr.requested_at)
    FROM hms.service_requests sr JOIN hms.facilities f ON f.id = sr.facility_id
    WHERE f.organization_id = $1 AND sr.patient_id = $2 AND sr.status = 'completed' AND ($3::uuid IS NULL OR sr.encounter_id = $3)`,
  pharmacy_dispense: `SELECT 'pharmacy_dispense', md.id, md.encounter_id, concat('Dispensed · ', coalesce(m.generic_name, m.brand_name, 'medication')), md.dispensed_at
    FROM hms.medication_dispenses md JOIN hms.patients p ON p.id = md.patient_id LEFT JOIN hms.medications m ON m.id = md.medication_id
    WHERE p.organization_id = $1 AND md.patient_id = $2 AND md.status = 'completed' AND ($3::uuid IS NULL OR md.encounter_id = $3)`,
  lab_order_item: `SELECT 'lab_order_item', li.id, lo.encounter_id, concat('Lab · ', coalesce(t.name, li.test_name_snapshot, 'test')), coalesce(lo.completed_at, lo.ordered_at)
    FROM hms.lab_order_items li JOIN hms.lab_orders lo ON lo.id = li.lab_order_id JOIN hms.patients pt ON pt.id = lo.patient_id LEFT JOIN hms.lab_test_catalog t ON t.id = li.test_id
    WHERE pt.organization_id = $1 AND lo.patient_id = $2 AND lo.status IN ('completed', 'verified', 'final') AND li.status NOT IN ('cancelled', 'rejected') AND ($3::uuid IS NULL OR lo.encounter_id = $3)`,
  imaging_study: `SELECT 'imaging_study', ist.id, io.encounter_id, concat('Imaging · ', coalesce(ist.modality, io.modality, 'study'), coalesce(' ' || io.body_site, '')), ist.study_date
    FROM hms.imaging_studies ist JOIN hms.imaging_orders io ON io.id = ist.imaging_order_id
    WHERE io.organization_id = $1 AND io.patient_id = $2 AND io.status IN ('performed', 'completed')
      AND EXISTS (SELECT 1 FROM hms.imaging_reports ir WHERE ir.imaging_study_id = ist.id AND ir.organization_id = io.organization_id AND ir.status = 'verified')
      AND ($3::uuid IS NULL OR io.encounter_id = $3)`,
};

const schema = z.object({ patientId: z.uuid('Choose a patient.'), encounterId: z.uuid().optional() }).strict();

export async function listBillableSources(organizationId: string, raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid filters.', parsed.error.issues);
  const { patientId, encounterId } = parsed.data;
  const union = Object.values(SOURCE_SQL).map((sql) => `(${sql})`).join('\nUNION ALL\n');
  const result = await query<{ source_type: string; source_id: string; encounter_id: string | null; label: string; occurred_at: Date | string | null }>(`
    SELECT s.source_type, s.source_id, s.encounter_id, s.label, s.occurred_at
    FROM (${union}) AS s(source_type, source_id, encounter_id, label, occurred_at)
    WHERE NOT EXISTS (SELECT 1 FROM hms.encounter_charges ec WHERE ec.organization_id = $1 AND ec.source_type = s.source_type AND ec.source_id = s.source_id AND ec.status <> 'reversed')
    ORDER BY s.occurred_at DESC NULLS LAST
    LIMIT 100`, [organizationId, patientId, encounterId ?? null]);
  return result.rows.map((r) => ({ sourceType: r.source_type, sourceId: r.source_id, encounterId: r.encounter_id, label: r.label,
    occurredAt: r.occurred_at instanceof Date ? r.occurred_at.toISOString() : r.occurred_at }));
}

