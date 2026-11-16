import { query } from '@/lib/database';

import type {
  CreateClinicalNoteDTO,
  UpdateClinicalNoteDTO,
} from './clinical-note.types';

import type {
  ClinicalNoteRow,
} from './clinical-note.mapper';

export interface ClinicalNoteSearchResult {
  rows: ClinicalNoteRow[];
  total: number;
}

export interface ClinicalNoteScopeRow {
  patient_id: string;
  encounter_id: string | null;
  author_staff_id: string | null;
  organization_id: string;
}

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

export async function clinicalNoteBelongsToOrganization(
  clinicalNoteId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.clinical_notes cn
        INNER JOIN hms.patients p
          ON p.id = cn.patient_id
        WHERE
          cn.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        clinicalNoteId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findClinicalNoteById(
  clinicalNoteId: string,
  organizationId: string
): Promise<ClinicalNoteRow | null> {
  const result =
    await query<ClinicalNoteRow>(
      `
        SELECT
          cn.id,
          cn.patient_id,
          cn.encounter_id,
          cn.author_staff_id,
          cn.note_type,
          cn.title,
          cn.body,
          cn.status,
          cn.signed_at,
          cn.signed_by,
          cn.amended_from_note_id,
          cn.confidential,
          cn.metadata,
          cn.created_at,
          cn.updated_at
        FROM hms.clinical_notes cn
        INNER JOIN hms.patients p
          ON p.id = cn.patient_id
        WHERE
          cn.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        clinicalNoteId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findClinicalNoteScope(
  clinicalNoteId: string,
  organizationId: string
): Promise<ClinicalNoteScopeRow | null> {
  const result =
    await query<ClinicalNoteScopeRow>(
      `
        SELECT
          cn.patient_id,
          cn.encounter_id,
          cn.author_staff_id,
          p.organization_id
        FROM hms.clinical_notes cn
        INNER JOIN hms.patients p
          ON p.id = cn.patient_id
        WHERE
          cn.id = $1
          AND p.organization_id = $2
        LIMIT 1;
      `,
      [
        clinicalNoteId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function amendmentSourceExists(
  noteId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ "?column?": number }>(
      `
        SELECT 1
        FROM hms.clinical_notes cn
        INNER JOIN hms.patients p
          ON p.id = cn.patient_id
        WHERE
          cn.id = $1
          AND cn.patient_id = $2
          AND p.organization_id = $3
        LIMIT 1;
      `,
      [
        noteId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function createClinicalNote(
  data: CreateClinicalNoteDTO
): Promise<ClinicalNoteRow> {
  const result =
    await query<ClinicalNoteRow>(
      `
        INSERT INTO hms.clinical_notes (
          patient_id,
          encounter_id,
          author_staff_id,
          note_type,
          title,
          body,
          status,
          signed_at,
          signed_by,
          amended_from_note_id,
          confidential,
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
          $12
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          author_staff_id,
          note_type,
          title,
          body,
          status,
          signed_at,
          signed_by,
          amended_from_note_id,
          confidential,
          metadata,
          created_at,
          updated_at;
      `,
      [
        data.patientId,
        data.encounterId ?? null,
        data.authorStaffId ?? null,
        data.noteType,
        data.title ?? null,
        data.body,
        data.status ?? 'final',
        data.signedAt ?? null,
        data.signedBy ?? null,
        data.amendedFromNoteId ?? null,
        data.confidential ?? false,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function searchClinicalNotes(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    authorStaffId?: string;
    noteType?: string;
    status?: string;
    confidential?: boolean;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<ClinicalNoteSearchResult> {
  const result =
    await query<
      ClinicalNoteRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          cn.id,
          cn.patient_id,
          cn.encounter_id,
          cn.author_staff_id,
          cn.note_type,
          cn.title,
          cn.body,
          cn.status,
          cn.signed_at,
          cn.signed_by,
          cn.amended_from_note_id,
          cn.confidential,
          cn.metadata,
          cn.created_at,
          cn.updated_at,
          COUNT(*) OVER() AS total_count
        FROM hms.clinical_notes cn
        INNER JOIN hms.patients p
          ON p.id = cn.patient_id
        WHERE
          p.organization_id = $1

          AND (
            $2::uuid IS NULL
            OR cn.patient_id = $2::uuid
          )

          AND (
            $3::uuid IS NULL
            OR cn.encounter_id = $3::uuid
          )

          AND (
            $4::uuid IS NULL
            OR cn.author_staff_id = $4::uuid
          )

          AND (
            $5::text IS NULL
            OR cn.note_type = $5
          )

          AND (
            $6::text IS NULL
            OR cn.status = $6
          )

          AND (
            $7::boolean IS NULL
            OR cn.confidential = $7::boolean
          )

          AND (
            $8::text IS NULL
            OR cn.title ILIKE '%' || $8 || '%'
            OR cn.body ILIKE '%' || $8 || '%'
            OR cn.note_type ILIKE '%' || $8 || '%'
          )

        ORDER BY
          cn.created_at DESC,
          cn.id DESC

        LIMIT $9
        OFFSET $10;
      `,
      [
        organizationId,
        options.patientId ?? null,
        options.encounterId ?? null,
        options.authorStaffId ?? null,
        options.noteType ?? null,
        options.status ?? null,
        options.confidential ?? null,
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

export async function updateClinicalNote(
  clinicalNoteId: string,
  organizationId: string,
  data: UpdateClinicalNoteDTO
): Promise<ClinicalNoteRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  if (
    data.encounterId !== undefined
  ) {
    fields.push(
      `encounter_id = $${index}`
    );
    values.push(data.encounterId);
    index++;
  }

  if (
    data.authorStaffId !== undefined
  ) {
    fields.push(
      `author_staff_id = $${index}`
    );
    values.push(data.authorStaffId);
    index++;
  }

  if (
    data.noteType !== undefined
  ) {
    fields.push(
      `note_type = $${index}`
    );
    values.push(data.noteType);
    index++;
  }

  if (
    data.title !== undefined
  ) {
    fields.push(
      `title = $${index}`
    );
    values.push(data.title);
    index++;
  }

  if (
    data.body !== undefined
  ) {
    fields.push(
      `body = $${index}`
    );
    values.push(data.body);
    index++;
  }

  if (
    data.status !== undefined
  ) {
    fields.push(
      `status = $${index}`
    );
    values.push(data.status);
    index++;
  }

  if (
    data.signedAt !== undefined
  ) {
    fields.push(
      `signed_at = $${index}`
    );
    values.push(data.signedAt);
    index++;
  }

  if (
    data.signedBy !== undefined
  ) {
    fields.push(
      `signed_by = $${index}`
    );
    values.push(data.signedBy);
    index++;
  }

  if (
    data.amendedFromNoteId !== undefined
  ) {
    fields.push(
      `amended_from_note_id = $${index}`
    );
    values.push(
      data.amendedFromNoteId
    );
    index++;
  }

  if (
    data.confidential !== undefined
  ) {
    fields.push(
      `confidential = $${index}`
    );
    values.push(data.confidential);
    index++;
  }

  if (
    data.metadata !== undefined
  ) {
    fields.push(
      `metadata = $${index}`
    );
    values.push(data.metadata);
    index++;
  }

  if (fields.length === 0) {
    return findClinicalNoteById(
      clinicalNoteId,
      organizationId
    );
  }

  fields.push(
    'updated_at = now()'
  );

  const noteIdIndex = index;
  values.push(clinicalNoteId);
  index++;

  const organizationIdIndex = index;
  values.push(organizationId);

  const result =
    await query<ClinicalNoteRow>(
      `
        UPDATE hms.clinical_notes cn
        SET
          ${fields.join(', ')}
        FROM hms.patients p
        WHERE
          cn.id = $${noteIdIndex}
          AND cn.patient_id = p.id
          AND p.organization_id = $${organizationIdIndex}
        RETURNING
          cn.id,
          cn.patient_id,
          cn.encounter_id,
          cn.author_staff_id,
          cn.note_type,
          cn.title,
          cn.body,
          cn.status,
          cn.signed_at,
          cn.signed_by,
          cn.amended_from_note_id,
          cn.confidential,
          cn.metadata,
          cn.created_at,
          cn.updated_at;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteClinicalNote(
  clinicalNoteId: string,
  organizationId: string
): Promise<ClinicalNoteRow | null> {
  const result =
    await query<ClinicalNoteRow>(
      `
        DELETE FROM hms.clinical_notes cn
        USING hms.patients p
        WHERE
          cn.id = $1
          AND cn.patient_id = p.id
          AND p.organization_id = $2
        RETURNING
          cn.id,
          cn.patient_id,
          cn.encounter_id,
          cn.author_staff_id,
          cn.note_type,
          cn.title,
          cn.body,
          cn.status,
          cn.signed_at,
          cn.signed_by,
          cn.amended_from_note_id,
          cn.confidential,
          cn.metadata,
          cn.created_at,
          cn.updated_at;
      `,
      [
        clinicalNoteId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}