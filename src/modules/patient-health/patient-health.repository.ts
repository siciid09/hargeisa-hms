import { query } from '@/lib/database';

// What a patient sees of their own record in the patient app (patient app plan, Step 1, 2026-12-05).
// Rules: the patient is found from the login through hms.patient_user_links only, never from an ID the
// app sends; every list names its columns (no SELECT *, no internal IDs of staff, no metadata); lab
// results are shown only when verified, not cancelled, not critical and not marked sensitive (owner decision
// 2026-12-05: critical and sensitive results are given in person); entered-in-error and draft records are left
// out; doctors' notes are not shared in version 1.

export interface PortalPatientIdentity {
  appUserId: string;
  patientId: string;
  organizationId: string;
}

type Row = Record<string, unknown>;

export interface PatientHealthOverview {
  patient: Row | null;
  allergies: Row[];
  conditions: Row[];
  observations: Row[];
  medications: Row[];
  labResults: Row[];
  encounters: Row[];
  appointments: Row[];
  admissions: Row[];
  /** Always empty in version 1: doctors' notes are not shared with patients. */
  clinicalNotes: Row[];
}

/**
 * Supabase auth user -> hms.app_users.auth_user_id -> hms.patient_user_links (active, 'self') -> patient.
 * The one and only way a login reaches a patient record.
 */
export async function findPatientForAuthUser(authUserId: string): Promise<PortalPatientIdentity | null> {
  const result = await query<{ app_user_id: string; patient_id: string; organization_id: string }>(`
    SELECT au.id AS app_user_id, pul.patient_id, pul.organization_id
    FROM hms.app_users au
    INNER JOIN hms.patient_user_links pul ON pul.user_id = au.id AND pul.active = true AND pul.relationship_type = 'self'
    INNER JOIN hms.patients p ON p.id = pul.patient_id AND p.organization_id = pul.organization_id
    INNER JOIN hms.organizations o ON o.id = pul.organization_id AND o.active = true
    WHERE au.auth_user_id = $1 AND au.status = 'active'
    LIMIT 1;
  `, [authUserId]);
  const row = result.rows[0];
  return row ? { appUserId: row.app_user_id, patientId: row.patient_id, organizationId: row.organization_id } : null;
}

const STAFF_NAME = (alias: string, column: string) =>
  `(SELECT NULLIF(concat_ws(' ', ${alias}.first_name, ${alias}.last_name), '') FROM hms.staff ${alias} WHERE ${alias}.id = ${column})`;

/** Lab results a patient may see (owner decision 2026-12-05): verified, not cancelled, not critical, and not a
 *  test the lab head marked sensitive (HIV, hepatitis, cancer or biopsy, pregnancy …): those are given in person. */
export const PATIENT_VISIBLE_LAB_RESULT = `lr.verified_at IS NOT NULL AND lr.cancelled_at IS NULL
  AND lr.result_status IN ('final', 'amended', 'corrected') AND COALESCE(lr.critical_result, false) = false
  AND COALESCE((t.metadata->>'patientAppSensitive')::boolean, false) = false`;

export async function getPatientHealthOverview(patientId: string, organizationId: string): Promise<PatientHealthOverview> {
  const patientResult = await query<Row>(`
    SELECT p.id, p.medical_record_number, p.first_name, p.middle_name, p.last_name, p.preferred_name,
      p.date_of_birth, p.sex_at_birth, p.blood_group, p.rhesus_factor, p.preferred_language
    FROM hms.patients p WHERE p.id = $1 AND p.organization_id = $2 LIMIT 1;
  `, [patientId, organizationId]);
  const patient = patientResult.rows[0] ?? null;
  const empty: PatientHealthOverview = { patient: null, allergies: [], conditions: [], observations: [], medications: [], labResults: [], encounters: [], appointments: [], admissions: [], clinicalNotes: [] };
  if (!patient) return empty;

  const [allergies, conditions, observations, medications, labResults, encounters, appointments, admissions] = await Promise.all([
    query<Row>(`
      SELECT a.id, a.substance_name, a.allergy_type, a.clinical_status, a.criticality, a.reaction_summary, a.onset_at, a.recorded_at
      FROM hms.allergies a
      WHERE a.patient_id = $1 AND COALESCE(a.verification_status, '') NOT IN ('entered-in-error', 'entered_in_error', 'refuted')
      ORDER BY a.recorded_at DESC NULLS LAST, a.id DESC;`, [patientId]),
    query<Row>(`
      SELECT c.id, c.name, c.code, c.category, c.clinical_status, c.severity, c.onset_at, c.abatement_at, c.recorded_at
      FROM hms.conditions c
      WHERE c.patient_id = $1 AND COALESCE(c.verification_status, '') NOT IN ('entered-in-error', 'entered_in_error', 'refuted')
      ORDER BY c.recorded_at DESC NULLS LAST, c.id DESC;`, [patientId]),
    query<Row>(`
      SELECT o.id, o.name, o.code, o.category, o.value_numeric, o.value_text, o.unit, o.reference_range_low, o.reference_range_high, o.observed_at
      FROM hms.observations o
      WHERE o.patient_id = $1 AND o.status IN ('final', 'amended', 'corrected')
      ORDER BY o.observed_at DESC NULLS LAST, o.id DESC LIMIT 200;`, [patientId]),
    query<Row>(`
      SELECT mr.id, mr.prescription_number, mr.status, mr.authored_at, mr.dose_text, mr.dose_quantity, mr.dose_unit, mr.route,
        mr.frequency_text, mr.duration_days, mr.start_at, mr.end_at, mr.as_needed, mr.instructions,
        m.generic_name AS medication_generic_name, m.brand_name AS medication_brand_name, m.dosage_form AS medication_dosage_form, m.strength AS medication_strength,
        ${STAFF_NAME('s', 'mr.requested_by_staff_id')} AS prescribed_by_name
      FROM hms.medication_requests mr LEFT JOIN hms.medications m ON m.id = mr.medication_id
      WHERE mr.patient_id = $1 AND mr.status IN ('active', 'completed', 'on-hold', 'on_hold', 'stopped')
      ORDER BY mr.authored_at DESC NULLS LAST, mr.id DESC;`, [patientId]),
    query<Row>(`
      SELECT lr.id, lr.result_status, lr.result_text, lr.conclusion, lr.resulted_at, lr.verified_at,
        t.name AS test_name, t.code AS test_code,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('name', i.analyte_name, 'valueNumeric', i.value_numeric, 'valueText', i.value_text, 'unit', i.unit,
          'referenceLow', i.reference_low, 'referenceHigh', i.reference_high, 'referenceText', i.reference_text, 'abnormal', i.abnormal_flag) ORDER BY i.sort_order, i.analyte_name)
          FROM hms.lab_result_items i WHERE i.lab_result_id = lr.id), '[]'::jsonb) AS items
      FROM hms.lab_results lr
      LEFT JOIN hms.lab_orders lo ON lo.id = lr.lab_order_id
      LEFT JOIN hms.lab_test_catalog t ON t.id = lo.test_id
      WHERE lr.patient_id = $1 AND ${PATIENT_VISIBLE_LAB_RESULT}
      ORDER BY lr.verified_at DESC, lr.id DESC;`, [patientId]),
    query<Row>(`
      SELECT e.id, e.encounter_number, e.encounter_type, e.status, e.started_at, e.ended_at, d.name AS department_name, f.name AS facility_name,
        ${STAFF_NAME('s', 'e.attending_staff_id')} AS attending_staff_name
      FROM hms.encounters e
      INNER JOIN hms.facilities f ON f.id = e.facility_id AND f.organization_id = $2
      LEFT JOIN hms.departments d ON d.id = e.department_id
      WHERE e.patient_id = $1
      ORDER BY e.started_at DESC NULLS LAST, e.id DESC;`, [patientId, organizationId]),
    query<Row>(`
      SELECT a.id, a.appointment_type, a.status, a.scheduled_start, a.scheduled_end, a.cancelled_at,
        d.name AS department_name, f.name AS facility_name, ${STAFF_NAME('s', 'a.provider_staff_id')} AS provider_name
      FROM hms.appointments a
      INNER JOIN hms.facilities f ON f.id = a.facility_id AND f.organization_id = $2
      LEFT JOIN hms.departments d ON d.id = a.department_id
      WHERE a.patient_id = $1
      ORDER BY a.scheduled_start DESC, a.id DESC;`, [patientId, organizationId]),
    query<Row>(`
      SELECT ad.id, ad.admission_number, ad.admission_type, ad.status, ad.admitted_at, ad.discharged_at, f.name AS facility_name, d.name AS department_name
      FROM hms.admissions ad
      INNER JOIN hms.encounters e ON e.id = ad.encounter_id
      INNER JOIN hms.facilities f ON f.id = e.facility_id AND f.organization_id = $2
      LEFT JOIN hms.departments d ON d.id = e.department_id
      WHERE ad.patient_id = $1
      ORDER BY ad.admitted_at DESC NULLS LAST, ad.id DESC;`, [patientId, organizationId]),
  ]);

  return {
    patient,
    allergies: allergies.rows,
    conditions: conditions.rows,
    observations: observations.rows,
    medications: medications.rows,
    labResults: labResults.rows,
    encounters: encounters.rows,
    appointments: appointments.rows,
    admissions: admissions.rows,
    clinicalNotes: [],
  };
}
