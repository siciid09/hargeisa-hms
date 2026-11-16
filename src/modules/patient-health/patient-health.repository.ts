import { query } from '@/lib/database';

export interface PortalPatientIdentity {
  appUserId: string;
  patientId: string;
  organizationId: string;
}

export interface PatientHealthOverview {
  patient: Record<string, unknown> | null;

  allergies: Record<string, unknown>[];

  conditions: Record<string, unknown>[];

  observations: Record<string, unknown>[];

  medications: Record<string, unknown>[];

  labResults: Record<string, unknown>[];

  encounters: Record<string, unknown>[];

  appointments: Record<string, unknown>[];

  admissions: Record<string, unknown>[];

  clinicalNotes: Record<string, unknown>[];
}


/**
 * Resolve:
 *
 * Supabase auth.users.id
 *      ↓
 * hms.app_users.auth_user_id
 *      ↓
 * patient_user_links.user_id
 *      ↓
 * patients.id
 */
export async function findPatientForAuthUser(
  authUserId: string
): Promise<PortalPatientIdentity | null> {
  const sql = `
    SELECT
      au.id AS app_user_id,
      pul.patient_id,
      pul.organization_id
    FROM hms.app_users au

    INNER JOIN hms.patient_user_links pul
      ON pul.user_id = au.id
      AND pul.active = true
      AND pul.relationship_type = 'self'

    INNER JOIN hms.patients p
      ON p.id = pul.patient_id
      AND p.organization_id = pul.organization_id

    INNER JOIN hms.organizations o
      ON o.id = pul.organization_id
      AND o.active = true

    WHERE
      au.auth_user_id = $1
      AND au.status = 'active'

    LIMIT 1;
  `;

  const result = await query<{
    app_user_id: string;
    patient_id: string;
    organization_id: string;
  }>(sql, [
    authUserId,
  ]);

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    appUserId: row.app_user_id,
    patientId: row.patient_id,
    organizationId: row.organization_id,
  };
}


export async function getPatientHealthOverview(
  patientId: string,
  organizationId: string
): Promise<PatientHealthOverview> {
  /*
   * First make absolutely sure the patient belongs
   * to the authenticated organization.
   */
  const patientResult = await query<Record<string, unknown>>(
    `
      SELECT
        p.*
      FROM hms.patients p
      WHERE
        p.id = $1
        AND p.organization_id = $2
      LIMIT 1;
    `,
    [
      patientId,
      organizationId,
    ]
  );

  const patient =
    patientResult.rows[0] ?? null;

  if (!patient) {
    return {
      patient: null,
      allergies: [],
      conditions: [],
      observations: [],
      medications: [],
      labResults: [],
      encounters: [],
      appointments: [],
      admissions: [],
      clinicalNotes: [],
    };
  }


  const [
    allergiesResult,
    conditionsResult,
    observationsResult,
    medicationsResult,
    labResultsResult,
    encountersResult,
    appointmentsResult,
    admissionsResult,
    clinicalNotesResult,
  ] = await Promise.all([

    /*
     * ALLERGIES
     */
    query<Record<string, unknown>>(
      `
        SELECT
          a.*
        FROM hms.allergies a
        WHERE
          a.patient_id = $1

        ORDER BY
          a.recorded_at DESC NULLS LAST,
          a.id DESC;
      `,
      [patientId]
    ),


    /*
     * CONDITIONS
     *
     * hms.conditions does not have created_at.
     * recorded_at is the appropriate date column.
     */
    query<Record<string, unknown>>(
      `
        SELECT
          c.*
        FROM hms.conditions c
        WHERE
          c.patient_id = $1

        ORDER BY
          c.recorded_at DESC NULLS LAST,
          c.id DESC;
      `,
      [patientId]
    ),


    /*
     * OBSERVATIONS
     *
     * Blood pressure, temperature, pulse,
     * measurements, clinical observations, etc.
     */
    query<Record<string, unknown>>(
      `
        SELECT
          o.*
        FROM hms.observations o
        WHERE
          o.patient_id = $1

        ORDER BY
          o.observed_at DESC NULLS LAST,
          o.id DESC;
      `,
      [patientId]
    ),


    /*
     * PATIENT MEDICATION REQUESTS / PRESCRIPTIONS
     *
     * We intentionally use medication_requests,
     * NOT the medications catalog.
     *
     * hms.medication_requests does not have
     * created_at. authored_at is used instead.
     */
    query<Record<string, unknown>>(
      `
        SELECT
          mr.*,

          m.code AS medication_code,
          m.generic_name AS medication_generic_name,
          m.brand_name AS medication_brand_name,
          m.dosage_form AS medication_dosage_form,
          m.strength AS medication_strength,
          m.route AS medication_default_route

        FROM hms.medication_requests mr

        LEFT JOIN hms.medications m
          ON m.id = mr.medication_id

        WHERE
          mr.patient_id = $1

        ORDER BY
          mr.authored_at DESC NULLS LAST,
          mr.id DESC;
      `,
      [patientId]
    ),


    /*
     * LAB RESULTS
     */
    query<Record<string, unknown>>(
      `
        SELECT
          lr.*
        FROM hms.lab_results lr
        WHERE
          lr.patient_id = $1

        ORDER BY
          lr.resulted_at DESC NULLS LAST,
          lr.created_at DESC NULLS LAST,
          lr.id DESC;
      `,
      [patientId]
    ),


    /*
     * ENCOUNTERS / VISITS
     */
    query<Record<string, unknown>>(
      `
        SELECT
          e.*,

          d.name AS department_name,

          s.first_name AS attending_staff_first_name,
          s.middle_name AS attending_staff_middle_name,
          s.last_name AS attending_staff_last_name

        FROM hms.encounters e

        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
          AND f.organization_id = $2

        LEFT JOIN hms.departments d
          ON d.id = e.department_id

        LEFT JOIN hms.staff s
          ON s.id = e.attending_staff_id

        WHERE
          e.patient_id = $1

        ORDER BY
          e.started_at DESC NULLS LAST,
          e.created_at DESC NULLS LAST,
          e.id DESC;
      `,
      [
        patientId,
        organizationId,
      ]
    ),


    /*
     * APPOINTMENTS
     */
    query<Record<string, unknown>>(
      `
        SELECT
          a.*,

          d.name AS department_name,

          s.first_name AS provider_first_name,
          s.middle_name AS provider_middle_name,
          s.last_name AS provider_last_name,

          f.name AS facility_name

        FROM hms.appointments a

        INNER JOIN hms.facilities f
          ON f.id = a.facility_id
          AND f.organization_id = $2

        LEFT JOIN hms.departments d
          ON d.id = a.department_id

        LEFT JOIN hms.staff s
          ON s.id = a.provider_staff_id

        WHERE
          a.patient_id = $1

        ORDER BY
          a.scheduled_start DESC,
          a.id DESC;
      `,
      [
        patientId,
        organizationId,
      ]
    ),


    /*
     * ADMISSIONS
     *
     * IMPORTANT:
     *
     * hms.admissions does NOT contain facility_id.
     *
     * Organization/facility relationship is resolved through:
     *
     * admissions.encounter_id
     *        ↓
     * encounters.id
     *        ↓
     * encounters.facility_id
     *        ↓
     * facilities.organization_id
     */
    query<Record<string, unknown>>(
      `
        SELECT
          ad.*

        FROM hms.admissions ad

        INNER JOIN hms.encounters e
          ON e.id = ad.encounter_id

        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
          AND f.organization_id = $2

        WHERE
          ad.patient_id = $1

        ORDER BY
          ad.admitted_at DESC NULLS LAST,
          ad.created_at DESC NULLS LAST,
          ad.id DESC;
      `,
      [
        patientId,
        organizationId,
      ]
    ),


    /*
     * CLINICAL NOTES
     *
     * Confidential notes are intentionally excluded
     * from patient portal response.
     */
    query<Record<string, unknown>>(
      `
        SELECT
          cn.*
        FROM hms.clinical_notes cn

        WHERE
          cn.patient_id = $1
          AND COALESCE(cn.confidential, false) = false

        ORDER BY
          cn.created_at DESC,
          cn.id DESC;
      `,
      [patientId]
    ),
  ]);


  return {
    patient,

    allergies:
      allergiesResult.rows,

    conditions:
      conditionsResult.rows,

    observations:
      observationsResult.rows,

    medications:
      medicationsResult.rows,

    labResults:
      labResultsResult.rows,

    encounters:
      encountersResult.rows,

    appointments:
      appointmentsResult.rows,

    admissions:
      admissionsResult.rows,

    clinicalNotes:
      clinicalNotesResult.rows,
  };
}
