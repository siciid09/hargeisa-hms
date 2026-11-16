import { query } from '@/lib/database';

import type {
  CreateProcedureDTO,
  UpdateProcedureDTO,
} from './procedure.types';

import type {
  ProcedureRow,
} from './procedure.mapper';

export interface ProcedureSearchResult {
  rows: ProcedureRow[];
  total: number;
}

export interface ProcedureScopeRow {
  patient_id: string;
  encounter_id: string | null;
  service_request_id:
    | string
    | null;
  performer_staff_id:
    | string
    | null;
  location_id:
    | string
    | null;
  organization_id: string;
}

const procedureSelect = `
  SELECT
    pr.id,
    pr.patient_id,
    pr.encounter_id,
    pr.service_request_id,
    pr.code_system,
    pr.code,
    pr.name,
    pr.status,
    pr.performed_start,
    pr.performed_end,
    pr.performer_staff_id,
    pr.location_id,
    pr.reason,
    pr.outcome,
    pr.complications,
    pr.note,
    pr.metadata
`;

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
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

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          e.id = $1
          AND e.patient_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        encounterId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function serviceRequestBelongsToPatient(
  serviceRequestId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.service_requests sr
        INNER JOIN hms.facilities f
          ON f.id = sr.facility_id
        WHERE
          sr.id = $1
          AND sr.patient_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        serviceRequestId,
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
    await query<{ "?column?": number }>(
      `
        SELECT 1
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

export async function locationBelongsToOrganization(
  locationId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.locations l
        INNER JOIN hms.facilities f
          ON f.id = l.facility_id
        WHERE
          l.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        locationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findProcedureById(
  procedureId: string,
  organizationId: string
): Promise<ProcedureRow | null> {
  const result =
    await query<ProcedureRow>(
      `
        ${procedureSelect}
        FROM hms.procedures pr
        INNER JOIN hms.patients p
          ON p.id = pr.patient_id
        WHERE
          pr.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        procedureId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findProcedureScope(
  procedureId: string,
  organizationId: string
): Promise<ProcedureScopeRow | null> {
  const result =
    await query<ProcedureScopeRow>(
      `
        SELECT
          pr.patient_id,
          pr.encounter_id,
          pr.service_request_id,
          pr.performer_staff_id,
          pr.location_id,
          p.organization_id
        FROM hms.procedures pr
        INNER JOIN hms.patients p
          ON p.id = pr.patient_id
        WHERE
          pr.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        procedureId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createProcedure(
  data: CreateProcedureDTO
): Promise<ProcedureRow> {
  const result =
    await query<ProcedureRow>(
      `
        INSERT INTO hms.procedures (
          patient_id,
          encounter_id,
          service_request_id,
          code_system,
          code,
          name,
          status,
          performed_start,
          performed_end,
          performer_staff_id,
          location_id,
          reason,
          outcome,
          complications,
          note,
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
          $13,
          $14,
          $15,
          $16
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          service_request_id,
          code_system,
          code,
          name,
          status,
          performed_start,
          performed_end,
          performer_staff_id,
          location_id,
          reason,
          outcome,
          complications,
          note,
          metadata;
      `,
      [
        data.patientId,
        data.encounterId ?? null,
        data.serviceRequestId ?? null,
        data.codeSystem ?? null,
        data.code ?? null,
        data.name,
        data.status ?? 'completed',
        data.performedStart ?? null,
        data.performedEnd ?? null,
        data.performerStaffId ?? null,
        data.locationId ?? null,
        data.reason ?? null,
        data.outcome ?? null,
        data.complications ?? null,
        data.note ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function searchProcedures(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    serviceRequestId?: string;
    codeSystem?: string;
    code?: string;
    name?: string;
    status?: string;
    performerStaffId?: string;
    locationId?: string;
    performedFrom?: string;
    performedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<ProcedureSearchResult> {
  const result =
    await query<
      ProcedureRow & {
        total_count:
          | string
          | number;
      }
    >(
      `
        ${procedureSelect},
        COUNT(*) OVER() AS total_count
        FROM hms.procedures pr
        INNER JOIN hms.patients p
          ON p.id = pr.patient_id
        WHERE
          p.organization_id = $1

          AND (
            $2::uuid IS NULL
            OR pr.patient_id = $2::uuid
          )

          AND (
            $3::uuid IS NULL
            OR pr.encounter_id = $3::uuid
          )

          AND (
            $4::uuid IS NULL
            OR pr.service_request_id = $4::uuid
          )

          AND (
            $5::text IS NULL
            OR pr.code_system = $5
          )

          AND (
            $6::text IS NULL
            OR pr.code ILIKE '%' || $6 || '%'
          )

          AND (
            $7::text IS NULL
            OR pr.name ILIKE '%' || $7 || '%'
          )

          AND (
            $8::text IS NULL
            OR pr.status = $8
          )

          AND (
            $9::uuid IS NULL
            OR pr.performer_staff_id = $9::uuid
          )

          AND (
            $10::uuid IS NULL
            OR pr.location_id = $10::uuid
          )

          AND (
            $11::timestamptz IS NULL
            OR pr.performed_start >= $11::timestamptz
          )

          AND (
            $12::timestamptz IS NULL
            OR pr.performed_start <= $12::timestamptz
          )

          AND (
            $13::text IS NULL
            OR pr.name ILIKE '%' || $13 || '%'
            OR pr.code ILIKE '%' || $13 || '%'
            OR pr.reason ILIKE '%' || $13 || '%'
            OR pr.outcome ILIKE '%' || $13 || '%'
            OR pr.note ILIKE '%' || $13 || '%'
          )

        ORDER BY
          COALESCE(
            pr.performed_start,
            'epoch'::timestamptz
          ) DESC,
          pr.id DESC

        LIMIT $14
        OFFSET $15;
      `,
      [
        organizationId,
        options.patientId ?? null,
        options.encounterId ?? null,
        options.serviceRequestId ?? null,
        options.codeSystem ?? null,
        options.code ?? null,
        options.name ?? null,
        options.status ?? null,
        options.performerStaffId ?? null,
        options.locationId ?? null,
        options.performedFrom ?? null,
        options.performedTo ?? null,
        options.q ?? null,
        options.limit,
        options.offset,
      ]
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows: result.rows.map(
      ({
        total_count: _totalCount,
        ...row
      }) => row
    ),
    total,
  };
}

export async function updateProcedure(
  procedureId: string,
  organizationId: string,
  data: UpdateProcedureDTO
): Promise<ProcedureRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  if (
    data.encounterId !== undefined
  ) {
    fields.push(
      `encounter_id = $${index}`
    );
    values.push(
      data.encounterId
    );
    index++;
  }

  if (
    data.serviceRequestId !== undefined
  ) {
    fields.push(
      `service_request_id = $${index}`
    );
    values.push(
      data.serviceRequestId
    );
    index++;
  }

  if (
    data.codeSystem !== undefined
  ) {
    fields.push(
      `code_system = $${index}`
    );
    values.push(
      data.codeSystem
    );
    index++;
  }

  if (
    data.code !== undefined
  ) {
    fields.push(
      `code = $${index}`
    );
    values.push(
      data.code
    );
    index++;
  }

  if (
    data.name !== undefined
  ) {
    fields.push(
      `name = $${index}`
    );
    values.push(
      data.name
    );
    index++;
  }

  if (
    data.status !== undefined
  ) {
    fields.push(
      `status = $${index}`
    );
    values.push(
      data.status
    );
    index++;
  }

  if (
    data.performedStart !== undefined
  ) {
    fields.push(
      `performed_start = $${index}`
    );
    values.push(
      data.performedStart
    );
    index++;
  }

  if (
    data.performedEnd !== undefined
  ) {
    fields.push(
      `performed_end = $${index}`
    );
    values.push(
      data.performedEnd
    );
    index++;
  }

  if (
    data.performerStaffId !== undefined
  ) {
    fields.push(
      `performer_staff_id = $${index}`
    );
    values.push(
      data.performerStaffId
    );
    index++;
  }

  if (
    data.locationId !== undefined
  ) {
    fields.push(
      `location_id = $${index}`
    );
    values.push(
      data.locationId
    );
    index++;
  }

  if (
    data.reason !== undefined
  ) {
    fields.push(
      `reason = $${index}`
    );
    values.push(
      data.reason
    );
    index++;
  }

  if (
    data.outcome !== undefined
  ) {
    fields.push(
      `outcome = $${index}`
    );
    values.push(
      data.outcome
    );
    index++;
  }

  if (
    data.complications !== undefined
  ) {
    fields.push(
      `complications = $${index}`
    );
    values.push(
      data.complications
    );
    index++;
  }

  if (
    data.note !== undefined
  ) {
    fields.push(
      `note = $${index}`
    );
    values.push(
      data.note
    );
    index++;
  }

  if (
    data.metadata !== undefined
  ) {
    fields.push(
      `metadata = $${index}`
    );
    values.push(
      data.metadata
    );
    index++;
  }

  if (fields.length === 0) {
    return findProcedureById(
      procedureId,
      organizationId
    );
  }

  const procedureIdIndex =
    index;

  values.push(
    procedureId
  );

  index++;

  const organizationIdIndex =
    index;

  values.push(
    organizationId
  );

  const result =
    await query<ProcedureRow>(
      `
        UPDATE hms.procedures pr
        SET
          ${fields.join(', ')}
        FROM hms.patients p
        WHERE
          pr.id = $${procedureIdIndex}
          AND pr.patient_id = p.id
          AND p.organization_id = $${organizationIdIndex}
        RETURNING
          pr.id,
          pr.patient_id,
          pr.encounter_id,
          pr.service_request_id,
          pr.code_system,
          pr.code,
          pr.name,
          pr.status,
          pr.performed_start,
          pr.performed_end,
          pr.performer_staff_id,
          pr.location_id,
          pr.reason,
          pr.outcome,
          pr.complications,
          pr.note,
          pr.metadata;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteProcedure(
  procedureId: string,
  organizationId: string
): Promise<ProcedureRow | null> {
  const result =
    await query<ProcedureRow>(
      `
        DELETE FROM hms.procedures pr
        USING hms.patients p
        WHERE
          pr.id = $1
          AND pr.patient_id = p.id
          AND p.organization_id = $2
        RETURNING
          pr.id,
          pr.patient_id,
          pr.encounter_id,
          pr.service_request_id,
          pr.code_system,
          pr.code,
          pr.name,
          pr.status,
          pr.performed_start,
          pr.performed_end,
          pr.performer_staff_id,
          pr.location_id,
          pr.reason,
          pr.outcome,
          pr.complications,
          pr.note,
          pr.metadata;
      `,
      [
        procedureId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}