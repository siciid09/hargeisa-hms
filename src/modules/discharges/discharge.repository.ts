import { markBedsForCleaning } from '@/modules/beds/bed-cleaning';
import {
  query,
  transaction,
} from '@/lib/database';
import { ConflictError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateDischargeDTO,
  UpdateDischargeDTO,
} from './discharge.types';

import type {
  DischargeRow,
} from './discharge.mapper';

export interface DischargeSearchResult {
  rows: Array<
    DischargeRow & {
      total_count:
        | string
        | number;
    }
  >;
  total: number;
}

export interface AdmissionScope {
  id: string;
  patient_id: string;
  encounter_id: string;
  facility_id: string;
  status: string;
}

export async function findAdmissionScope(
  admissionId: string,
  organizationId: string
): Promise<AdmissionScope | null> {
  const result =
    await query<AdmissionScope>(
      `
        SELECT
          a.id,
          a.patient_id,
          a.encounter_id,
          e.facility_id,
          a.status
        FROM hms.admissions a
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          a.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        admissionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.patients
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findDischargeById(
  organizationId: string,
  dischargeId: string
): Promise<DischargeRow | null> {
  const result =
    await query<DischargeRow>(
      `
        SELECT
          d.id,
          d.admission_id,
          d.patient_id,
          d.encounter_id,
          d.discharged_by_staff_id,
          d.discharged_at,
          d.disposition,
          d.final_diagnosis_summary,
          d.treatment_summary,
          d.discharge_instructions,
          d.follow_up_plan,
          d.medication_summary,
          d.condition_at_discharge,
          d.metadata,
          d.created_at
        FROM hms.discharges d
        INNER JOIN hms.admissions a
          ON a.id = d.admission_id
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          d.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        dischargeId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findDischargeByAdmissionId(
  organizationId: string,
  admissionId: string
): Promise<DischargeRow | null> {
  const result =
    await query<DischargeRow>(
      `
        SELECT
          d.id,
          d.admission_id,
          d.patient_id,
          d.encounter_id,
          d.discharged_by_staff_id,
          d.discharged_at,
          d.disposition,
          d.final_diagnosis_summary,
          d.treatment_summary,
          d.discharge_instructions,
          d.follow_up_plan,
          d.medication_summary,
          d.condition_at_discharge,
          d.metadata,
          d.created_at
        FROM hms.discharges d
        INNER JOIN hms.admissions a
          ON a.id = d.admission_id
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          d.admission_id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        admissionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createDischarge(
  organizationId: string,
  authUserId: string,
  data: CreateDischargeDTO
): Promise<DischargeRow> {
  return transaction(async (client) => {
    /*
     * Lock the admission row so concurrent discharge
     * requests cannot race through the lifecycle.
     */
    const admissionResult =
      await client.query<AdmissionScope>(
        `
          SELECT
            a.id,
            a.patient_id,
            a.encounter_id,
            e.facility_id,
            a.status
          FROM hms.admissions a
          INNER JOIN hms.encounters e
            ON e.id = a.encounter_id
          INNER JOIN hms.facilities f
            ON f.id = e.facility_id
          WHERE
            a.id = $1
            AND f.organization_id = $2
          FOR UPDATE;
        `,
        [
          data.admissionId,
          organizationId,
        ]
      );

    const admission =
      admissionResult.rows[0];

    if (!admission) {
      throw new Error(
        `Admission '${data.admissionId}' was not found in this organization.`
      );
    }

    if (admission.status !== 'admitted') {
      throw new ConflictError('Only an admitted patient can be discharged.');
    }

    /*
     * Re-check patient/encounter consistency inside
     * the transaction.
     */
    if (
      admission.patient_id !==
      data.patientId
    ) {
      throw new Error(
        'The discharge patient does not match the admission patient.'
      );
    }

    if (
      admission.encounter_id !==
      data.encounterId
    ) {
      throw new Error(
        'The discharge encounter does not match the admission encounter.'
      );
    }

    const openNursingTasks = await client.query<{ id: string }>(
      `SELECT nt.id
       FROM hms.nursing_tasks nt
       WHERE nt.patient_id = $1
         AND (nt.admission_id = $2 OR (nt.admission_id IS NULL AND nt.encounter_id = $3))
         AND nt.status IN ('pending','in_progress')
       ORDER BY nt.id
       FOR UPDATE;`,
      [admission.patient_id,admission.id,admission.encounter_id],
    );
    if (openNursingTasks.rowCount) {
      throw new ConflictError('Resolve each open Nursing task before discharge: complete it, cancel it with a reason, or record a follow-up disposition.');
    }

    /*
     * Create the discharge record.
     *
     * The UNIQUE constraint on hms.discharges.admission_id
     * remains the final database-level protection against
     * duplicate discharge records.
     */
    const actorResult = await client.query<{ id: string }>(`
      SELECT s.id
      FROM hms.app_users u
      INNER JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
      WHERE u.auth_user_id = $1
      ORDER BY s.updated_at DESC, s.id
      LIMIT 1;
    `, [authUserId, organizationId]);
    const dischargedByStaffId = actorResult.rows[0]?.id;
    if (!dischargedByStaffId) throw new Error('The signed-in staff account could not be resolved in this organization.');

    const dischargeResult =
      await client.query<DischargeRow>(
        `
          INSERT INTO hms.discharges (
            admission_id,
            patient_id,
            encounter_id,
            discharged_by_staff_id,
            discharged_at,
            disposition,
            final_diagnosis_summary,
            treatment_summary,
            discharge_instructions,
            follow_up_plan,
            medication_summary,
            condition_at_discharge,
            metadata
          )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9,
            $10,
            $11,
            $12,
            $13
          )
          RETURNING
            id,
            admission_id,
            patient_id,
            encounter_id,
            discharged_by_staff_id,
            discharged_at,
            disposition,
            final_diagnosis_summary,
            treatment_summary,
            discharge_instructions,
            follow_up_plan,
            medication_summary,
            condition_at_discharge,
            metadata,
            created_at;
        `,
        [
          data.admissionId,
          data.patientId,
          data.encounterId,
          dischargedByStaffId,
          data.dischargedAt,
          data.disposition ?? null,
          data.finalDiagnosisSummary ?? null,
          data.treatmentSummary ?? null,
          data.dischargeInstructions ?? null,
          data.followUpPlan ?? null,
          data.medicationSummary ?? null,
          data.conditionAtDischarge ?? null,
          data.metadata ?? {},
        ]
      );

    const discharge =
      dischargeResult.rows[0];

    if (!discharge) {
      throw new Error(
        'Failed to create discharge record.'
      );
    }

    /*
     * Mark the admission as discharged.
     */
    await client.query(
      `
        UPDATE hms.admissions
        SET
          status = 'discharged',
          discharged_at = $1,
          discharge_disposition = $2,
          updated_at = now()
        WHERE
          id = $3;
      `,
      [
        data.dischargedAt,
        data.disposition ?? null,
        data.admissionId,
      ]
    );

    /*
     * Mark the encounter as completed.
     *
     * This keeps the encounter lifecycle consistent
     * with the admission/discharge lifecycle.
     */
    await client.query(
      `
        UPDATE hms.encounters
        SET
          status = 'completed',
          ended_at = $1,
          discharge_disposition = $2,
          updated_at = now()
        WHERE
          id = $3;
      `,
      [
        data.dischargedAt,
        data.disposition ?? null,
        data.encounterId,
      ]
    );

    /*
     * Close all active bed assignments for this admission.
     *
     * The bed itself is intentionally not modified here.
     * Bed operational_status describes whether the bed is
     * operational/usable; bed_assignments describe occupancy.
     */
    const freedBeds = await client.query<{ bed_id: string }>(
      `
        UPDATE hms.bed_assignments
        SET
          ends_at = $1,
          status = 'completed'
        WHERE
          admission_id = $2
          AND status = 'active'
          AND ends_at IS NULL
        RETURNING bed_id;
      `,
      [
        data.dischargedAt,
        data.admissionId,
      ]
    );
    // M6: the freed bed needs cleaning before the next patient.
    await markBedsForCleaning(client, freedBeds.rows.map((r) => r.bed_id));

    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'admission.discharged',
      entityType: 'discharge',
      entityId: discharge.id,
      patientId: admission.patient_id,
      encounterId: admission.encounter_id,
      newValues: {
        admissionId: admission.id,
        status: 'discharged',
        disposition: data.disposition,
        dischargedAt: data.dischargedAt,
      },
    });

    return discharge;
  });
}

export async function searchDischarges(
  organizationId: string,
  options: {
    admissionId?: string;
    patientId?: string;
    encounterId?: string;
    dischargedByStaffId?: string;
    disposition?: string;
    dischargedFrom?: string;
    dischargedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<DischargeSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE
      f.organization_id = $1
  `;

  const addCondition = (
    sql: string,
    value: unknown
  ) => {
    where += `
      AND ${sql.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (
    options.admissionId
  ) {
    addCondition(
      `d.admission_id = $INDEX`,
      options.admissionId
    );
  }

  if (
    options.patientId
  ) {
    addCondition(
      `d.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (
    options.encounterId
  ) {
    addCondition(
      `d.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (
    options.dischargedByStaffId
  ) {
    addCondition(
      `d.discharged_by_staff_id = $INDEX`,
      options.dischargedByStaffId
    );
  }

  if (
    options.disposition
  ) {
    addCondition(
      `d.disposition = $INDEX`,
      options.disposition
    );
  }

  if (
    options.dischargedFrom
  ) {
    addCondition(
      `d.discharged_at >= $INDEX`,
      options.dischargedFrom
    );
  }

  if (
    options.dischargedTo
  ) {
    addCondition(
      `d.discharged_at <= $INDEX`,
      options.dischargedTo
    );
  }

  if (options.q) {
    where += `
      AND (
        d.disposition ILIKE $${index}
        OR d.final_diagnosis_summary ILIKE $${index}
        OR d.treatment_summary ILIKE $${index}
        OR d.discharge_instructions ILIKE $${index}
        OR d.follow_up_plan ILIKE $${index}
        OR d.medication_summary ILIKE $${index}
        OR d.condition_at_discharge ILIKE $${index}
      )
    `;

    values.push(
      `%${options.q}%`
    );

    index++;
  }

  const limitIndex =
    index;

  const offsetIndex =
    index + 1;

  values.push(
    options.limit,
    options.offset
  );

  const result =
    await query<
      DischargeRow & {
        total_count:
          | string
          | number;
      }
    >(
      `
        SELECT
          d.id,
          d.admission_id,
          d.patient_id,
          d.encounter_id,
          d.discharged_by_staff_id,
          d.discharged_at,
          d.disposition,
          d.final_diagnosis_summary,
          d.treatment_summary,
          d.discharge_instructions,
          d.follow_up_plan,
          d.medication_summary,
          d.condition_at_discharge,
          d.metadata,
          d.created_at,
          COUNT(*) OVER() AS total_count
        FROM hms.discharges d
        INNER JOIN hms.admissions a
          ON a.id = d.admission_id
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        ${where}
        ORDER BY
          d.discharged_at DESC,
          d.id DESC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex};
      `,
      values
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows:
      result.rows,
    total,
  };
}

export async function updateDischarge(
  organizationId: string,
  dischargeId: string,
  data: UpdateDischargeDTO
): Promise<DischargeRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    admissionId:
      'admission_id',

    patientId:
      'patient_id',

    encounterId:
      'encounter_id',

    dischargedByStaffId:
      'discharged_by_staff_id',

    dischargedAt:
      'discharged_at',

    disposition:
      'disposition',

    finalDiagnosisSummary:
      'final_diagnosis_summary',

    treatmentSummary:
      'treatment_summary',

    dischargeInstructions:
      'discharge_instructions',

    followUpPlan:
      'follow_up_plan',

    medicationSummary:
      'medication_summary',

    conditionAtDischarge:
      'condition_at_discharge',

    metadata:
      'metadata',
  };

  const values: unknown[] = [];

  const setClauses: string[] = [];

  let index = 1;

  for (
    const [key, value]
    of Object.entries(data)
  ) {
    if (
      value === undefined
    ) {
      continue;
    }

    const column =
      fieldMap[key];

    if (!column) {
      continue;
    }

    setClauses.push(
      `${column} = $${index}`
    );

    values.push(value);
    index++;
  }

  if (
    setClauses.length === 0
  ) {
    return findDischargeById(
      organizationId,
      dischargeId
    );
  }

  const dischargeIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    dischargeId,
    organizationId
  );

  const result =
    await query<DischargeRow>(
      `
        UPDATE hms.discharges d

        SET
          ${setClauses.join(', ')}

        FROM hms.admissions a
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        WHERE
          d.id = $${dischargeIndex}
          AND d.admission_id = a.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          d.id,
          d.admission_id,
          d.patient_id,
          d.encounter_id,
          d.discharged_by_staff_id,
          d.discharged_at,
          d.disposition,
          d.final_diagnosis_summary,
          d.treatment_summary,
          d.discharge_instructions,
          d.follow_up_plan,
          d.medication_summary,
          d.condition_at_discharge,
          d.metadata,
          d.created_at;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteDischarge(
  organizationId: string,
  dischargeId: string
): Promise<DischargeRow | null> {
  const result =
    await query<DischargeRow>(
      `
        DELETE FROM hms.discharges d

        USING hms.admissions a
        INNER JOIN hms.encounters e
          ON e.id = a.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        WHERE
          d.id = $1
          AND d.admission_id = a.id
          AND f.organization_id = $2

        RETURNING
          d.id,
          d.admission_id,
          d.patient_id,
          d.encounter_id,
          d.discharged_by_staff_id,
          d.discharged_at,
          d.disposition,
          d.final_diagnosis_summary,
          d.treatment_summary,
          d.discharge_instructions,
          d.follow_up_plan,
          d.medication_summary,
          d.condition_at_discharge,
          d.metadata,
          d.created_at;
      `,
      [
        dischargeId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}
