import { query } from '@/lib/database';

import type {
  CreateObservationDTO,
  UpdateObservationDTO,
} from './observation.types';

import type {
  ObservationRow,
} from './observation.mapper';

export interface ObservationSearchResult {
  rows: ObservationRow[];
  total: number;
}

export interface ObservationScopeRow {
  patient_id: string;
  encounter_id: string | null;
  requested_service_id: string | null;
  recorded_by: string | null;
  organization_id: string;
}

const observationSelect = `
  SELECT
    o.id,
    o.patient_id,
    o.encounter_id,
    o.requested_service_id,
    o.code_system,
    o.code,
    o.name,
    o.category,
    o.value_numeric,
    o.value_text,
    o.value_boolean,
    o.value_datetime,
    o.unit,
    o.reference_range_low,
    o.reference_range_high,
    o.interpretation,
    o.status,
    o.observed_at,
    o.recorded_by,
    o.body_site,
    o.method,
    o.note,
    o.metadata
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

export async function findObservationById(
  observationId: string,
  organizationId: string
): Promise<ObservationRow | null> {
  const result =
    await query<ObservationRow>(
      `
        ${observationSelect}
        FROM hms.observations o
        INNER JOIN hms.patients p
          ON p.id = o.patient_id
        WHERE
          o.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        observationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findObservationScope(
  observationId: string,
  organizationId: string
): Promise<ObservationScopeRow | null> {
  const result =
    await query<ObservationScopeRow>(
      `
        SELECT
          o.patient_id,
          o.encounter_id,
          o.requested_service_id,
          o.recorded_by,
          p.organization_id
        FROM hms.observations o
        INNER JOIN hms.patients p
          ON p.id = o.patient_id
        WHERE
          o.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        observationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createObservation(
  data: CreateObservationDTO
): Promise<ObservationRow> {
  const result =
    await query<ObservationRow>(
      `
        INSERT INTO hms.observations (
          patient_id,
          encounter_id,
          requested_service_id,
          code_system,
          code,
          name,
          category,
          value_numeric,
          value_text,
          value_boolean,
          value_datetime,
          unit,
          reference_range_low,
          reference_range_high,
          interpretation,
          status,
          observed_at,
          recorded_by,
          body_site,
          method,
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
          $16,
          COALESCE($17::timestamptz, now()),
          $18,
          $19,
          $20,
          $21,
          $22
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          requested_service_id,
          code_system,
          code,
          name,
          category,
          value_numeric,
          value_text,
          value_boolean,
          value_datetime,
          unit,
          reference_range_low,
          reference_range_high,
          interpretation,
          status,
          observed_at,
          recorded_by,
          body_site,
          method,
          note,
          metadata;
      `,
      [
        data.patientId,
        data.encounterId ?? null,
        data.requestedServiceId ?? null,
        data.codeSystem ?? null,
        data.code ?? null,
        data.name,
        data.category ?? null,
        data.valueNumeric ?? null,
        data.valueText ?? null,
        data.valueBoolean ?? null,
        data.valueDatetime ?? null,
        data.unit ?? null,
        data.referenceRangeLow ?? null,
        data.referenceRangeHigh ?? null,
        data.interpretation ?? null,
        data.status ?? 'final',
        data.observedAt ?? null,
        data.recordedBy ?? null,
        data.bodySite ?? null,
        data.method ?? null,
        data.note ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function searchObservations(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    requestedServiceId?: string;
    codeSystem?: string;
    code?: string;
    name?: string;
    category?: string;
    status?: string;
    recordedBy?: string;
    observedFrom?: string;
    observedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<ObservationSearchResult> {
  const result =
    await query<
      ObservationRow & {
        total_count: string | number;
      }
    >(
      `
        ${observationSelect},
        COUNT(*) OVER() AS total_count
        FROM hms.observations o
        INNER JOIN hms.patients p
          ON p.id = o.patient_id
        WHERE
          p.organization_id = $1

          AND (
            $2::uuid IS NULL
            OR o.patient_id = $2::uuid
          )

          AND (
            $3::uuid IS NULL
            OR o.encounter_id = $3::uuid
          )

          AND (
            $4::uuid IS NULL
            OR o.requested_service_id = $4::uuid
          )

          AND (
            $5::text IS NULL
            OR o.code_system = $5
          )

          AND (
            $6::text IS NULL
            OR o.code ILIKE '%' || $6 || '%'
          )

          AND (
            $7::text IS NULL
            OR o.name ILIKE '%' || $7 || '%'
          )

          AND (
            $8::text IS NULL
            OR o.category = $8
          )

          AND (
            $9::text IS NULL
            OR o.status = $9
          )

          AND (
            $10::uuid IS NULL
            OR o.recorded_by = $10::uuid
          )

          AND (
            $11::timestamptz IS NULL
            OR o.observed_at >= $11::timestamptz
          )

          AND (
            $12::timestamptz IS NULL
            OR o.observed_at <= $12::timestamptz
          )

          AND (
            $13::text IS NULL
            OR o.name ILIKE '%' || $13 || '%'
            OR o.code ILIKE '%' || $13 || '%'
            OR o.value_text ILIKE '%' || $13 || '%'
            OR o.interpretation ILIKE '%' || $13 || '%'
            OR o.note ILIKE '%' || $13 || '%'
          )

        ORDER BY
          o.observed_at DESC,
          o.id DESC

        LIMIT $14
        OFFSET $15;
      `,
      [
        organizationId,
        options.patientId ?? null,
        options.encounterId ?? null,
        options.requestedServiceId ?? null,
        options.codeSystem ?? null,
        options.code ?? null,
        options.name ?? null,
        options.category ?? null,
        options.status ?? null,
        options.recordedBy ?? null,
        options.observedFrom ?? null,
        options.observedTo ?? null,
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

export async function updateObservation(
  observationId: string,
  organizationId: string,
  data: UpdateObservationDTO
): Promise<ObservationRow | null> {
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
    data.requestedServiceId !== undefined
  ) {
    fields.push(
      `requested_service_id = $${index}`
    );
    values.push(
      data.requestedServiceId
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
    data.category !== undefined
  ) {
    fields.push(
      `category = $${index}`
    );
    values.push(
      data.category
    );
    index++;
  }

  if (
    data.valueNumeric !== undefined
  ) {
    fields.push(
      `value_numeric = $${index}`
    );
    values.push(
      data.valueNumeric
    );
    index++;
  }

  if (
    data.valueText !== undefined
  ) {
    fields.push(
      `value_text = $${index}`
    );
    values.push(
      data.valueText
    );
    index++;
  }

  if (
    data.valueBoolean !== undefined
  ) {
    fields.push(
      `value_boolean = $${index}`
    );
    values.push(
      data.valueBoolean
    );
    index++;
  }

  if (
    data.valueDatetime !== undefined
  ) {
    fields.push(
      `value_datetime = $${index}`
    );
    values.push(
      data.valueDatetime
    );
    index++;
  }

  if (
    data.unit !== undefined
  ) {
    fields.push(
      `unit = $${index}`
    );
    values.push(
      data.unit
    );
    index++;
  }

  if (
    data.referenceRangeLow !== undefined
  ) {
    fields.push(
      `reference_range_low = $${index}`
    );
    values.push(
      data.referenceRangeLow
    );
    index++;
  }

  if (
    data.referenceRangeHigh !== undefined
  ) {
    fields.push(
      `reference_range_high = $${index}`
    );
    values.push(
      data.referenceRangeHigh
    );
    index++;
  }

  if (
    data.interpretation !== undefined
  ) {
    fields.push(
      `interpretation = $${index}`
    );
    values.push(
      data.interpretation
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
    data.observedAt !== undefined
  ) {
    fields.push(
      `observed_at = $${index}`
    );
    values.push(
      data.observedAt
    );
    index++;
  }

  if (
    data.recordedBy !== undefined
  ) {
    fields.push(
      `recorded_by = $${index}`
    );
    values.push(
      data.recordedBy
    );
    index++;
  }

  if (
    data.bodySite !== undefined
  ) {
    fields.push(
      `body_site = $${index}`
    );
    values.push(
      data.bodySite
    );
    index++;
  }

  if (
    data.method !== undefined
  ) {
    fields.push(
      `method = $${index}`
    );
    values.push(
      data.method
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
    return findObservationById(
      observationId,
      organizationId
    );
  }

  const observationIdIndex = index;

  values.push(
    observationId
  );

  index++;

  const organizationIdIndex = index;

  values.push(
    organizationId
  );

  const result =
    await query<ObservationRow>(
      `
        UPDATE hms.observations o
        SET
          ${fields.join(', ')}
        FROM hms.patients p
        WHERE
          o.id = $${observationIdIndex}
          AND o.patient_id = p.id
          AND p.organization_id = $${organizationIdIndex}
        RETURNING
          o.id,
          o.patient_id,
          o.encounter_id,
          o.requested_service_id,
          o.code_system,
          o.code,
          o.name,
          o.category,
          o.value_numeric,
          o.value_text,
          o.value_boolean,
          o.value_datetime,
          o.unit,
          o.reference_range_low,
          o.reference_range_high,
          o.interpretation,
          o.status,
          o.observed_at,
          o.recorded_by,
          o.body_site,
          o.method,
          o.note,
          o.metadata;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteObservation(
  observationId: string,
  organizationId: string
): Promise<ObservationRow | null> {
  const result =
    await query<ObservationRow>(
      `
        DELETE FROM hms.observations o
        USING hms.patients p
        WHERE
          o.id = $1
          AND o.patient_id = p.id
          AND p.organization_id = $2
        RETURNING
          o.id,
          o.patient_id,
          o.encounter_id,
          o.requested_service_id,
          o.code_system,
          o.code,
          o.name,
          o.category,
          o.value_numeric,
          o.value_text,
          o.value_boolean,
          o.value_datetime,
          o.unit,
          o.reference_range_low,
          o.reference_range_high,
          o.interpretation,
          o.status,
          o.observed_at,
          o.recorded_by,
          o.body_site,
          o.method,
          o.note,
          o.metadata;
      `,
      [
        observationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}