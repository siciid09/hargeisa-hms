import { query } from '@/lib/database';

import type {
  CreateAllergyDTO,
  UpdateAllergyDTO,
} from './allergy.types';

import type {
  AllergyRow,
} from './allergy.mapper';

export interface AllergySearchResult {
  rows: AllergyRow[];
  total: number;
}

export interface AllergyScopeRow {
  patient_id: string;
  encounter_id: string | null;
  recorded_by: string | null;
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

export async function findAllergyById(
  allergyId: string,
  organizationId: string
): Promise<AllergyRow | null> {
  const sql = `
    SELECT
      a.id,
      a.patient_id,
      a.encounter_id,
      a.substance_code,
      a.substance_name,
      a.allergy_type,
      a.clinical_status,
      a.verification_status,
      a.criticality,
      a.reaction_summary,
      a.onset_at,
      a.recorded_by,
      a.recorded_at,
      a.note,
      a.metadata
    FROM hms.allergies a
    INNER JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE
      a.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AllergyRow>(
      sql,
      [
        allergyId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findAllergyScope(
  allergyId: string,
  organizationId: string
): Promise<AllergyScopeRow | null> {
  const sql = `
    SELECT
      a.patient_id,
      a.encounter_id,
      a.recorded_by,
      p.organization_id
    FROM hms.allergies a
    INNER JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE
      a.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AllergyScopeRow>(
      sql,
      [
        allergyId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createAllergy(
  data: CreateAllergyDTO
): Promise<AllergyRow> {
  const sql = `
    INSERT INTO hms.allergies (
      patient_id,
      encounter_id,
      substance_code,
      substance_name,
      allergy_type,
      clinical_status,
      verification_status,
      criticality,
      reaction_summary,
      onset_at,
      recorded_by,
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
      $13
    )
    RETURNING
      id,
      patient_id,
      encounter_id,
      substance_code,
      substance_name,
      allergy_type,
      clinical_status,
      verification_status,
      criticality,
      reaction_summary,
      onset_at,
      recorded_by,
      recorded_at,
      note,
      metadata;
  `;

  const result =
    await query<AllergyRow>(
      sql,
      [
        data.patientId,
        data.encounterId ?? null,
        data.substanceCode ?? null,
        data.substanceName,
        data.allergyType ?? null,
        data.clinicalStatus ?? null,
        data.verificationStatus ?? null,
        data.criticality ?? null,
        data.reactionSummary ?? null,
        data.onsetAt ?? null,
        data.recordedBy ?? null,
        data.note ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function searchAllergies(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    substanceCode?: string;
    substanceName?: string;
    allergyType?: string;
    clinicalStatus?: string;
    verificationStatus?: string;
    criticality?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<AllergySearchResult> {
  const sql = `
    SELECT
      a.id,
      a.patient_id,
      a.encounter_id,
      a.substance_code,
      a.substance_name,
      a.allergy_type,
      a.clinical_status,
      a.verification_status,
      a.criticality,
      a.reaction_summary,
      a.onset_at,
      a.recorded_by,
      a.recorded_at,
      a.note,
      a.metadata,
      COUNT(*) OVER() AS total_count
    FROM hms.allergies a
    INNER JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE
      p.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR a.patient_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR a.encounter_id = $3::uuid
      )

      AND (
        $4::text IS NULL
        OR a.substance_code ILIKE '%' || $4 || '%'
      )

      AND (
        $5::text IS NULL
        OR a.substance_name ILIKE '%' || $5 || '%'
      )

      AND (
        $6::text IS NULL
        OR a.allergy_type = $6
      )

      AND (
        $7::text IS NULL
        OR a.clinical_status = $7
      )

      AND (
        $8::text IS NULL
        OR a.verification_status = $8
      )

      AND (
        $9::text IS NULL
        OR a.criticality = $9
      )

      AND (
        $10::text IS NULL
        OR a.substance_name ILIKE '%' || $10 || '%'
        OR a.substance_code ILIKE '%' || $10 || '%'
        OR a.reaction_summary ILIKE '%' || $10 || '%'
        OR a.note ILIKE '%' || $10 || '%'
      )

    ORDER BY
      a.recorded_at DESC,
      a.id DESC

    LIMIT $11
    OFFSET $12;
  `;

  const result =
    await query<
      AllergyRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.patientId ?? null,
        options.encounterId ?? null,
        options.substanceCode ?? null,
        options.substanceName ?? null,
        options.allergyType ?? null,
        options.clinicalStatus ?? null,
        options.verificationStatus ?? null,
        options.criticality ?? null,
        options.q ?? null,
        options.limit,
        options.offset,
      ]
    );

  const total =
    result.rows.length > 0
      ? Number(result.rows[0].total_count)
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

export async function updateAllergy(
  allergyId: string,
  organizationId: string,
  data: UpdateAllergyDTO
): Promise<AllergyRow | null> {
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

  if (data.substanceCode !== undefined) {
    fields.push(
      `substance_code = $${index}`
    );
    values.push(data.substanceCode);
    index++;
  }

  if (data.substanceName !== undefined) {
    fields.push(
      `substance_name = $${index}`
    );
    values.push(data.substanceName);
    index++;
  }

  if (data.allergyType !== undefined) {
    fields.push(
      `allergy_type = $${index}`
    );
    values.push(data.allergyType);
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

  if (data.criticality !== undefined) {
    fields.push(
      `criticality = $${index}`
    );
    values.push(data.criticality);
    index++;
  }

  if (data.reactionSummary !== undefined) {
    fields.push(
      `reaction_summary = $${index}`
    );
    values.push(data.reactionSummary);
    index++;
  }

  if (data.onsetAt !== undefined) {
    fields.push(
      `onset_at = $${index}`
    );
    values.push(data.onsetAt);
    index++;
  }

  if (data.recordedBy !== undefined) {
    fields.push(
      `recorded_by = $${index}`
    );
    values.push(data.recordedBy);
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
    return findAllergyById(
      allergyId,
      organizationId
    );
  }

  const allergyIdIndex = index;
  values.push(allergyId);
  index++;

  const organizationIdIndex = index;
  values.push(organizationId);

  const sql = `
    UPDATE hms.allergies a
    SET
      ${fields.join(', ')}
    FROM hms.patients p
    WHERE
      a.id = $${allergyIdIndex}
      AND a.patient_id = p.id
      AND p.organization_id = $${organizationIdIndex}
    RETURNING
      a.id,
      a.patient_id,
      a.encounter_id,
      a.substance_code,
      a.substance_name,
      a.allergy_type,
      a.clinical_status,
      a.verification_status,
      a.criticality,
      a.reaction_summary,
      a.onset_at,
      a.recorded_by,
      a.recorded_at,
      a.note,
      a.metadata;
  `;

  const result =
    await query<AllergyRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteAllergy(
  allergyId: string,
  organizationId: string
): Promise<AllergyRow | null> {
  const sql = `
    DELETE FROM hms.allergies a
    USING hms.patients p
    WHERE
      a.id = $1
      AND a.patient_id = p.id
      AND p.organization_id = $2
    RETURNING
      a.id,
      a.patient_id,
      a.encounter_id,
      a.substance_code,
      a.substance_name,
      a.allergy_type,
      a.clinical_status,
      a.verification_status,
      a.criticality,
      a.reaction_summary,
      a.onset_at,
      a.recorded_by,
      a.recorded_at,
      a.note,
      a.metadata;
  `;

  const result =
    await query<AllergyRow>(
      sql,
      [
        allergyId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}