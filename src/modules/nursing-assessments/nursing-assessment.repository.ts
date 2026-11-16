import { query } from "@/lib/database";

import type {
  CreateNursingAssessmentInput,
  NursingAssessmentListFilters,
  UpdateNursingAssessmentInput,
} from "./nursing-assessment.types";

import type {
  NursingAssessmentRow,
} from "./nursing-assessment.mapper";

const BASE_SELECT = `
  SELECT
    na.id,
    na.patient_id,
    na.encounter_id,
    na.admission_id,
    na.assessment_type,
    na.assessed_by_staff_id,
    na.assessed_at,
    na.summary,
    na.fall_risk,
    na.pressure_injury_risk,
    na.nutrition_risk,
    na.mobility_status,
    na.care_needs,
    na.metadata
  FROM hms.nursing_assessments na
`;

export async function findNursingAssessmentById(
  organizationId: string,
  nursingAssessmentId: string
): Promise<NursingAssessmentRow | null> {
  const result = await query<NursingAssessmentRow>(
    `
      ${BASE_SELECT}
      INNER JOIN hms.encounters e
        ON e.id = na.encounter_id
      INNER JOIN hms.facilities f
        ON f.id = e.facility_id
      WHERE
        na.id = $1
        AND f.organization_id = $2
      LIMIT 1
    `,
    [
      nursingAssessmentId,
      organizationId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function findPatientInOrganization(
  organizationId: string,
  patientId: string
): Promise<{ id: string } | null> {
  const result = await query<{ id: string }>(
    `
      SELECT p.id
      FROM hms.patients p
      WHERE
        p.id = $1
        AND p.organization_id = $2
      LIMIT 1
    `,
    [
      patientId,
      organizationId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function findEncounterInOrganization(
  organizationId: string,
  encounterId: string
): Promise<{
  id: string;
  patient_id: string;
  facility_id: string;
} | null> {
  const result = await query<{
    id: string;
    patient_id: string;
    facility_id: string;
  }>(
    `
      SELECT
        e.id,
        e.patient_id,
        e.facility_id
      FROM hms.encounters e
      INNER JOIN hms.facilities f
        ON f.id = e.facility_id
      WHERE
        e.id = $1
        AND f.organization_id = $2
      LIMIT 1
    `,
    [
      encounterId,
      organizationId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function findAdmissionInOrganization(
  organizationId: string,
  admissionId: string
): Promise<{
  id: string;
  encounter_id: string;
  patient_id: string;
} | null> {
  const result = await query<{
    id: string;
    encounter_id: string;
    patient_id: string;
  }>(
    `
      SELECT
        a.id,
        a.encounter_id,
        a.patient_id
      FROM hms.admissions a
      INNER JOIN hms.encounters e
        ON e.id = a.encounter_id
      INNER JOIN hms.facilities f
        ON f.id = e.facility_id
      WHERE
        a.id = $1
        AND f.organization_id = $2
      LIMIT 1
    `,
    [
      admissionId,
      organizationId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function findStaffInOrganization(
  organizationId: string,
  staffId: string
): Promise<{ id: string } | null> {
  const result = await query<{ id: string }>(
    `
      SELECT s.id
      FROM hms.staff s
      WHERE
        s.id = $1
        AND s.organization_id = $2
      LIMIT 1
    `,
    [
      staffId,
      organizationId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function createNursingAssessment(
  data: CreateNursingAssessmentInput
): Promise<NursingAssessmentRow> {
  const result =
    await query<NursingAssessmentRow>(
      `
        INSERT INTO hms.nursing_assessments (
          patient_id,
          encounter_id,
          admission_id,
          assessment_type,
          assessed_by_staff_id,
          assessed_at,
          summary,
          fall_risk,
          pressure_injury_risk,
          nutrition_risk,
          mobility_status,
          care_needs,
          metadata
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          COALESCE($6, now()),
          $7,
          $8,
          $9,
          $10,
          $11,
          $12,
          COALESCE($13, '{}'::jsonb)
        )
        RETURNING
          id,
          patient_id,
          encounter_id,
          admission_id,
          assessment_type,
          assessed_by_staff_id,
          assessed_at,
          summary,
          fall_risk,
          pressure_injury_risk,
          nutrition_risk,
          mobility_status,
          care_needs,
          metadata
      `,
      [
        data.patientId,
        data.encounterId,
        data.admissionId ?? null,
        data.assessmentType ?? null,
        data.assessedByStaffId,
        data.assessedAt ?? null,
        data.summary ?? null,
        data.fallRisk ?? null,
        data.pressureInjuryRisk ?? null,
        data.nutritionRisk ?? null,
        data.mobilityStatus ?? null,
        data.careNeeds ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function listNursingAssessments(
  organizationId: string,
  filters: NursingAssessmentListFilters
): Promise<{
  rows: NursingAssessmentRow[];
  total: number;
}> {
  const conditions: string[] = [
    "f.organization_id = $1",
  ];

  const values: unknown[] = [
    organizationId,
  ];

  let parameterIndex = 2;

  if (filters.patientId) {
    conditions.push(
      `na.patient_id = $${parameterIndex}`
    );

    values.push(filters.patientId);

    parameterIndex++;
  }

  if (filters.encounterId) {
    conditions.push(
      `na.encounter_id = $${parameterIndex}`
    );

    values.push(filters.encounterId);

    parameterIndex++;
  }

  if (filters.admissionId) {
    conditions.push(
      `na.admission_id = $${parameterIndex}`
    );

    values.push(filters.admissionId);

    parameterIndex++;
  }

  if (filters.assessedByStaffId) {
    conditions.push(
      `na.assessed_by_staff_id = $${parameterIndex}`
    );

    values.push(filters.assessedByStaffId);

    parameterIndex++;
  }

  if (filters.assessmentType) {
    conditions.push(
      `na.assessment_type = $${parameterIndex}`
    );

    values.push(filters.assessmentType);

    parameterIndex++;
  }

  const whereClause =
    conditions.join("\nAND ");

  const countResult =
    await query<{ count: string }>(
      `
        SELECT COUNT(*)::text AS count
        FROM hms.nursing_assessments na
        INNER JOIN hms.encounters e
          ON e.id = na.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE ${whereClause}
      `,
      values
    );

  const rowsResult =
    await query<NursingAssessmentRow>(
      `
        SELECT
          na.id,
          na.patient_id,
          na.encounter_id,
          na.admission_id,
          na.assessment_type,
          na.assessed_by_staff_id,
          na.assessed_at,
          na.summary,
          na.fall_risk,
          na.pressure_injury_risk,
          na.nutrition_risk,
          na.mobility_status,
          na.care_needs,
          na.metadata
        FROM hms.nursing_assessments na
        INNER JOIN hms.encounters e
          ON e.id = na.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE ${whereClause}
        ORDER BY
          na.assessed_at DESC,
          na.id DESC
        LIMIT $${parameterIndex}
        OFFSET $${parameterIndex + 1}
      `,
      [
        ...values,
        filters.limit,
        filters.offset,
      ]
    );

  return {
    rows: rowsResult.rows,
    total: Number(
      countResult.rows[0]?.count ?? 0
    ),
  };
}

const UPDATE_COLUMN_MAP = {
  assessmentType: "assessment_type",
  summary: "summary",
  fallRisk: "fall_risk",
  pressureInjuryRisk: "pressure_injury_risk",
  nutritionRisk: "nutrition_risk",
  mobilityStatus: "mobility_status",
  careNeeds: "care_needs",
  metadata: "metadata",
} as const;

export async function updateNursingAssessment(
  organizationId: string,
  nursingAssessmentId: string,
  data: UpdateNursingAssessmentInput
): Promise<NursingAssessmentRow | null> {
  const entries = Object.entries(data).filter(
    ([, value]) => value !== undefined
  );

  if (entries.length === 0) {
    return findNursingAssessmentById(
      organizationId,
      nursingAssessmentId
    );
  }

  const assignments: string[] = [];

  const values: unknown[] = [
    nursingAssessmentId,
    organizationId,
  ];

  let parameterIndex = 3;

  for (const [key, value] of entries) {
    const column =
      UPDATE_COLUMN_MAP[
        key as keyof typeof UPDATE_COLUMN_MAP
      ];

    if (!column) {
      continue;
    }

    assignments.push(
      `${column} = $${parameterIndex}`
    );

    values.push(value);

    parameterIndex++;
  }

  if (assignments.length === 0) {
    return findNursingAssessmentById(
      organizationId,
      nursingAssessmentId
    );
  }

  const result =
    await query<NursingAssessmentRow>(
      `
        UPDATE hms.nursing_assessments na
        SET ${assignments.join(", ")}
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE
          na.id = $1
          AND na.encounter_id = e.id
          AND f.organization_id = $2
        RETURNING
          na.id,
          na.patient_id,
          na.encounter_id,
          na.admission_id,
          na.assessment_type,
          na.assessed_by_staff_id,
          na.assessed_at,
          na.summary,
          na.fall_risk,
          na.pressure_injury_risk,
          na.nutrition_risk,
          na.mobility_status,
          na.care_needs,
          na.metadata
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteNursingAssessment(
  organizationId: string,
  nursingAssessmentId: string
): Promise<boolean> {
  const result = await query(
    `
      DELETE FROM hms.nursing_assessments na
      USING
        hms.encounters e,
        hms.facilities f
      WHERE
        na.id = $1
        AND na.encounter_id = e.id
        AND e.facility_id = f.id
        AND f.organization_id = $2
    `,
    [
      nursingAssessmentId,
      organizationId,
    ]
  );

  return (result.rowCount ?? 0) > 0;
}