import { query } from '@/lib/database';

import type {
  CreateConditionDTO,
  UpdateConditionDTO,
} from './condition.types';

import type {
  ConditionRow,
} from './condition.mapper';

export interface ConditionSearchResult {
  rows: ConditionRow[];
  total: number;
}

export interface ConditionScopeRow {
  patient_id: string;
  encounter_id: string | null;
  diagnosed_by: string | null;
  organization_id: string;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      e.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        encounterId,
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
  const sql = `
    SELECT 1
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      e.id = $1
      AND e.patient_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        encounterId,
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
  const sql = `
    SELECT 1
    FROM hms.staff
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findConditionById(
  conditionId: string,
  organizationId: string
): Promise<ConditionRow | null> {
  const sql = `
    SELECT
      c.id,
      c.patient_id,
      c.encounter_id,
      c.code_system,
      c.code,
      c.name,
      c.category,
      c.clinical_status,
      c.verification_status,
      c.severity,
      c.onset_at,
      c.abatement_at,
      c.diagnosed_by,
      c.recorded_at,
      c.note,
      c.metadata
    FROM hms.conditions c
    INNER JOIN hms.patients p
      ON p.id = c.patient_id
    WHERE
      c.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ConditionRow>(
      sql,
      [
        conditionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findConditionScope(
  conditionId: string,
  organizationId: string
): Promise<ConditionScopeRow | null> {
  const sql = `
    SELECT
      c.patient_id,
      c.encounter_id,
      c.diagnosed_by,
      p.organization_id
    FROM hms.conditions c
    INNER JOIN hms.patients p
      ON p.id = c.patient_id
    WHERE
      c.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ConditionScopeRow>(
      sql,
      [
        conditionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createCondition(
  data: CreateConditionDTO
): Promise<ConditionRow> {
  const sql = `
    INSERT INTO hms.conditions (
      patient_id,
      encounter_id,
      code_system,
      code,
      name,
      category,
      clinical_status,
      verification_status,
      severity,
      onset_at,
      abatement_at,
      diagnosed_by,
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
      $14
    )
    RETURNING
      id,
      patient_id,
      encounter_id,
      code_system,
      code,
      name,
      category,
      clinical_status,
      verification_status,
      severity,
      onset_at,
      abatement_at,
      diagnosed_by,
      recorded_at,
      note,
      metadata;
  `;

  const result =
    await query<ConditionRow>(
      sql,
      [
        data.patientId,
        data.encounterId ?? null,
        data.codeSystem ?? null,
        data.code ?? null,
        data.name,
        data.category ?? null,
        data.clinicalStatus ?? null,
        data.verificationStatus ?? null,
        data.severity ?? null,
        data.onsetAt ?? null,
        data.abatementAt ?? null,
        data.diagnosedBy ?? null,
        data.note ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function searchConditions(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    codeSystem?: string;
    code?: string;
    name?: string;
    category?: string;
    clinicalStatus?: string;
    verificationStatus?: string;
    severity?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<ConditionSearchResult> {
  const sql = `
    SELECT
      c.id,
      c.patient_id,
      c.encounter_id,
      c.code_system,
      c.code,
      c.name,
      c.category,
      c.clinical_status,
      c.verification_status,
      c.severity,
      c.onset_at,
      c.abatement_at,
      c.diagnosed_by,
      c.recorded_at,
      c.note,
      c.metadata,
      COUNT(*) OVER() AS total_count
    FROM hms.conditions c
    INNER JOIN hms.patients p
      ON p.id = c.patient_id
    WHERE
      p.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR c.patient_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR c.encounter_id = $3::uuid
      )

      AND (
        $4::text IS NULL
        OR c.code_system = $4
      )

      AND (
        $5::text IS NULL
        OR c.code ILIKE '%' || $5 || '%'
      )

      AND (
        $6::text IS NULL
        OR c.name ILIKE '%' || $6 || '%'
      )

      AND (
        $7::text IS NULL
        OR c.category = $7
      )

      AND (
        $8::text IS NULL
        OR c.clinical_status = $8
      )

      AND (
        $9::text IS NULL
        OR c.verification_status = $9
      )

      AND (
        $10::text IS NULL
        OR c.severity = $10
      )

      AND (
        $11::text IS NULL
        OR c.name ILIKE '%' || $11 || '%'
        OR c.code ILIKE '%' || $11 || '%'
        OR c.note ILIKE '%' || $11 || '%'
      )

    ORDER BY
      c.recorded_at DESC,
      c.id DESC

    LIMIT $12
    OFFSET $13;
  `;

  const result =
    await query<
      ConditionRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.patientId ?? null,
        options.encounterId ?? null,
        options.codeSystem ?? null,
        options.code ?? null,
        options.name ?? null,
        options.category ?? null,
        options.clinicalStatus ?? null,
        options.verificationStatus ?? null,
        options.severity ?? null,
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

export async function updateCondition(
  conditionId: string,
  organizationId: string,
  data: UpdateConditionDTO
): Promise<ConditionRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  if (data.encounterId !== undefined) {
    fields.push(
      `encounter_id = $${index}`
    );
    values.push(data.encounterId);
    index++;
  }

  if (data.codeSystem !== undefined) {
    fields.push(
      `code_system = $${index}`
    );
    values.push(data.codeSystem);
    index++;
  }

  if (data.code !== undefined) {
    fields.push(
      `code = $${index}`
    );
    values.push(data.code);
    index++;
  }

  if (data.name !== undefined) {
    fields.push(
      `name = $${index}`
    );
    values.push(data.name);
    index++;
  }

  if (data.category !== undefined) {
    fields.push(
      `category = $${index}`
    );
    values.push(data.category);
    index++;
  }

  if (data.clinicalStatus !== undefined) {
    fields.push(
      `clinical_status = $${index}`
    );
    values.push(data.clinicalStatus);
    index++;
  }

  if (data.verificationStatus !== undefined) {
    fields.push(
      `verification_status = $${index}`
    );
    values.push(data.verificationStatus);
    index++;
  }

  if (data.severity !== undefined) {
    fields.push(
      `severity = $${index}`
    );
    values.push(data.severity);
    index++;
  }

  if (data.onsetAt !== undefined) {
    fields.push(
      `onset_at = $${index}`
    );
    values.push(data.onsetAt);
    index++;
  }

  if (data.abatementAt !== undefined) {
    fields.push(
      `abatement_at = $${index}`
    );
    values.push(data.abatementAt);
    index++;
  }

  if (data.diagnosedBy !== undefined) {
    fields.push(
      `diagnosed_by = $${index}`
    );
    values.push(data.diagnosedBy);
    index++;
  }

  if (data.note !== undefined) {
    fields.push(
      `note = $${index}`
    );
    values.push(data.note);
    index++;
  }

  if (data.metadata !== undefined) {
    fields.push(
      `metadata = $${index}`
    );
    values.push(data.metadata);
    index++;
  }

  if (fields.length === 0) {
    return findConditionById(
      conditionId,
      organizationId
    );
  }

  const conditionIdIndex = index;
  values.push(conditionId);
  index++;

  const organizationIdIndex = index;
  values.push(organizationId);

  const sql = `
    UPDATE hms.conditions c
    SET
      ${fields.join(', ')}
    FROM hms.patients p
    WHERE
      c.id = $${conditionIdIndex}
      AND c.patient_id = p.id
      AND p.organization_id = $${organizationIdIndex}
    RETURNING
      c.id,
      c.patient_id,
      c.encounter_id,
      c.code_system,
      c.code,
      c.name,
      c.category,
      c.clinical_status,
      c.verification_status,
      c.severity,
      c.onset_at,
      c.abatement_at,
      c.diagnosed_by,
      c.recorded_at,
      c.note,
      c.metadata;
  `;

  const result =
    await query<ConditionRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteCondition(
  conditionId: string,
  organizationId: string
): Promise<ConditionRow | null> {
  const sql = `
    DELETE FROM hms.conditions c
    USING hms.patients p
    WHERE
      c.id = $1
      AND c.patient_id = p.id
      AND p.organization_id = $2
    RETURNING
      c.id,
      c.patient_id,
      c.encounter_id,
      c.code_system,
      c.code,
      c.name,
      c.category,
      c.clinical_status,
      c.verification_status,
      c.severity,
      c.onset_at,
      c.abatement_at,
      c.diagnosed_by,
      c.recorded_at,
      c.note,
      c.metadata;
  `;

  const result =
    await query<ConditionRow>(
      sql,
      [
        conditionId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}