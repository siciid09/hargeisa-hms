import {
  query,
} from '@/lib/database';

import type {
  CreateTriageAssessmentDTO,
  UpdateTriageAssessmentDTO,
} from './triage-assessment.types';

import type {
  TriageAssessmentRow,
} from './triage-assessment.mapper';

export interface TriageAssessmentSearchResult {
  rows: TriageAssessmentRow[];
  total: number;
}

export interface TriageAssessmentScopeRow {
  patient_id: string;
  encounter_id: string;
  facility_id: string;
  organization_id: string;
  assessed_by_staff_id: string | null;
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
        WHERE id = $1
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

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterMatchesPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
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
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE id = $1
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

export async function createTriageAssessment(
  data: CreateTriageAssessmentDTO
): Promise<TriageAssessmentRow> {
  const result =
    await query<TriageAssessmentRow>(
      `
        INSERT INTO hms.triage_assessments (
          patient_id,
          encounter_id,
          triage_level,
          chief_complaint,
          arrival_mode,
          assessed_by_staff_id,
          assessed_at,
          pain_score,
          consciousness_level,
          notes,
          metadata
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          triage_level,
          chief_complaint,
          arrival_mode,
          assessed_by_staff_id,
          assessed_at,
          pain_score,
          consciousness_level,
          notes,
          metadata;
      `,
      [
        data.patientId,
        data.encounterId,
        data.triageLevel ?? null,
        data.chiefComplaint ?? null,
        data.arrivalMode ?? null,
        data.assessedByStaffId ?? null,
        data.assessedAt ??
          new Date().toISOString(),
        data.painScore ?? null,
        data.consciousnessLevel ?? null,
        data.notes ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function findTriageAssessmentById(
  triageAssessmentId: string,
  organizationId: string
): Promise<TriageAssessmentRow | null> {
  const result =
    await query<TriageAssessmentRow>(
      `
        SELECT
          ta.id,
          ta.patient_id,
          ta.encounter_id,
          ta.triage_level,
          ta.chief_complaint,
          ta.arrival_mode,
          ta.assessed_by_staff_id,
          ta.assessed_at,
          ta.pain_score,
          ta.consciousness_level,
          ta.notes,
          ta.metadata
        FROM hms.triage_assessments ta
        INNER JOIN hms.encounters e
          ON e.id = ta.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE ta.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        triageAssessmentId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findTriageAssessmentScope(
  triageAssessmentId: string,
  organizationId: string
): Promise<TriageAssessmentScopeRow | null> {
  const result =
    await query<TriageAssessmentScopeRow>(
      `
        SELECT
          ta.patient_id,
          ta.encounter_id,
          e.facility_id,
          f.organization_id,
          ta.assessed_by_staff_id
        FROM hms.triage_assessments ta
        INNER JOIN hms.encounters e
          ON e.id = ta.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE ta.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        triageAssessmentId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchTriageAssessments(
  organizationId: string,
  options: {
    patientId?: string;
    encounterId?: string;
    triageLevel?: string;
    arrivalMode?: string;
    assessedByStaffId?: string;
    consciousnessLevel?: string;
    assessedFrom?: string;
    assessedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<TriageAssessmentSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE f.organization_id = $1
  `;

  const addCondition = (
    clause: string,
    value: unknown
  ) => {
    where += `
      AND ${clause.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (options.patientId) {
    addCondition(
      `ta.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (options.encounterId) {
    addCondition(
      `ta.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (options.triageLevel) {
    addCondition(
      `ta.triage_level = $INDEX`,
      options.triageLevel
    );
  }

  if (options.arrivalMode) {
    addCondition(
      `ta.arrival_mode = $INDEX`,
      options.arrivalMode
    );
  }

  if (options.assessedByStaffId) {
    addCondition(
      `ta.assessed_by_staff_id = $INDEX`,
      options.assessedByStaffId
    );
  }

  if (options.consciousnessLevel) {
    addCondition(
      `ta.consciousness_level = $INDEX`,
      options.consciousnessLevel
    );
  }

  if (options.assessedFrom) {
    addCondition(
      `ta.assessed_at >= $INDEX`,
      options.assessedFrom
    );
  }

  if (options.assessedTo) {
    addCondition(
      `ta.assessed_at <= $INDEX`,
      options.assessedTo
    );
  }

  if (options.q) {
    where += `
      AND (
        ta.triage_level ILIKE $${index}
        OR ta.chief_complaint ILIKE $${index}
        OR ta.arrival_mode ILIKE $${index}
        OR ta.consciousness_level ILIKE $${index}
        OR ta.notes ILIKE $${index}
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
      TriageAssessmentRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          ta.id,
          ta.patient_id,
          ta.encounter_id,
          ta.triage_level,
          ta.chief_complaint,
          ta.arrival_mode,
          ta.assessed_by_staff_id,
          ta.assessed_at,
          ta.pain_score,
          ta.consciousness_level,
          ta.notes,
          ta.metadata,
          COUNT(*) OVER() AS total_count
        FROM hms.triage_assessments ta
        INNER JOIN hms.encounters e
          ON e.id = ta.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        ${where}

        ORDER BY
          ta.assessed_at DESC,
          ta.id DESC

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
      result.rows.map(
        ({
          total_count: _totalCount,
          ...row
        }) => row
      ),
    total,
  };
}

export async function updateTriageAssessment(
  triageAssessmentId: string,
  organizationId: string,
  data: UpdateTriageAssessmentDTO
): Promise<TriageAssessmentRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    patientId:
      'patient_id',
    encounterId:
      'encounter_id',
    triageLevel:
      'triage_level',
    chiefComplaint:
      'chief_complaint',
    arrivalMode:
      'arrival_mode',
    assessedByStaffId:
      'assessed_by_staff_id',
    assessedAt:
      'assessed_at',
    painScore:
      'pain_score',
    consciousnessLevel:
      'consciousness_level',
    notes:
      'notes',
    metadata:
      'metadata',
  };

  const setClauses: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  for (const [
    key,
    value,
  ] of Object.entries(data)) {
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
    return findTriageAssessmentById(
      triageAssessmentId,
      organizationId
    );
  }

  const idIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    triageAssessmentId,
    organizationId
  );

  const result =
    await query<TriageAssessmentRow>(
      `
        UPDATE hms.triage_assessments ta
        SET
          ${setClauses.join(', ')}

        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        WHERE
          ta.id = $${idIndex}
          AND ta.encounter_id = e.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          ta.id,
          ta.patient_id,
          ta.encounter_id,
          ta.triage_level,
          ta.chief_complaint,
          ta.arrival_mode,
          ta.assessed_by_staff_id,
          ta.assessed_at,
          ta.pain_score,
          ta.consciousness_level,
          ta.notes,
          ta.metadata;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteTriageAssessment(
  triageAssessmentId: string,
  organizationId: string
): Promise<TriageAssessmentRow | null> {
  const result =
    await query<TriageAssessmentRow>(
      `
        DELETE FROM hms.triage_assessments ta
        USING hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          ta.id = $1
          AND ta.encounter_id = e.id
          AND f.organization_id = $2

        RETURNING
          ta.id,
          ta.patient_id,
          ta.encounter_id,
          ta.triage_level,
          ta.chief_complaint,
          ta.arrival_mode,
          ta.assessed_by_staff_id,
          ta.assessed_at,
          ta.pain_score,
          ta.consciousness_level,
          ta.notes,
          ta.metadata;
      `,
      [
        triageAssessmentId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}