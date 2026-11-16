import { query } from '@/lib/database';

import type {
  CreateCarePlanGoalDTO,
  UpdateCarePlanGoalDTO,
} from './care-plan-goal.types';

import type {
  CarePlanGoalRow,
} from './care-plan-goal.mapper';

export interface CarePlanGoalSearchResult {
  rows: CarePlanGoalRow[];
  total: number;
}

export interface CarePlanGoalScopeRow {
  care_plan_id: string;
  patient_id: string;
  encounter_id: string | null;
  organization_id: string;
}

export async function carePlanBelongsToOrganization(
  carePlanId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.care_plans cp
    INNER JOIN hms.patients p
      ON p.id = cp.patient_id
    WHERE
      cp.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        carePlanId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findCarePlanScope(
  carePlanId: string,
  organizationId: string
): Promise<CarePlanGoalScopeRow | null> {
  const sql = `
    SELECT
      cp.id AS care_plan_id,
      cp.patient_id,
      cp.encounter_id,
      p.organization_id
    FROM hms.care_plans cp
    INNER JOIN hms.patients p
      ON p.id = cp.patient_id
    WHERE
      cp.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<CarePlanGoalScopeRow>(
      sql,
      [
        carePlanId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findCarePlanGoalById(
  goalId: string,
  organizationId: string
): Promise<CarePlanGoalRow | null> {
  const sql = `
    SELECT
      cpg.id,
      cpg.care_plan_id,
      cpg.description,
      cpg.target_value,
      cpg.target_date,
      cpg.status,
      cpg.outcome,
      cpg.created_at
    FROM hms.care_plan_goals cpg
    INNER JOIN hms.care_plans cp
      ON cp.id = cpg.care_plan_id
    INNER JOIN hms.patients p
      ON p.id = cp.patient_id
    WHERE
      cpg.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<CarePlanGoalRow>(
      sql,
      [
        goalId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findCarePlanGoalScope(
  goalId: string,
  organizationId: string
): Promise<CarePlanGoalScopeRow | null> {
  const sql = `
    SELECT
      cpg.care_plan_id,
      cp.patient_id,
      cp.encounter_id,
      p.organization_id
    FROM hms.care_plan_goals cpg
    INNER JOIN hms.care_plans cp
      ON cp.id = cpg.care_plan_id
    INNER JOIN hms.patients p
      ON p.id = cp.patient_id
    WHERE
      cpg.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<CarePlanGoalScopeRow>(
      sql,
      [
        goalId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createCarePlanGoal(
  data: CreateCarePlanGoalDTO
): Promise<CarePlanGoalRow> {
  const sql = `
    INSERT INTO hms.care_plan_goals (
      care_plan_id,
      description,
      target_value,
      target_date,
      status,
      outcome
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6
    )
    RETURNING
      id,
      care_plan_id,
      description,
      target_value,
      target_date,
      status,
      outcome,
      created_at;
  `;

  const result =
    await query<CarePlanGoalRow>(
      sql,
      [
        data.carePlanId,
        data.description,
        data.targetValue ?? null,
        data.targetDate ?? null,
        data.status ?? 'active',
        data.outcome ?? null,
      ]
    );

  return result.rows[0];
}

export async function searchCarePlanGoals(
  organizationId: string,
  options: {
    carePlanId?: string;
    status?: string;
    targetDateFrom?: string;
    targetDateTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<CarePlanGoalSearchResult> {
  const sql = `
    SELECT
      cpg.id,
      cpg.care_plan_id,
      cpg.description,
      cpg.target_value,
      cpg.target_date,
      cpg.status,
      cpg.outcome,
      cpg.created_at,
      COUNT(*) OVER() AS total_count
    FROM hms.care_plan_goals cpg
    INNER JOIN hms.care_plans cp
      ON cp.id = cpg.care_plan_id
    INNER JOIN hms.patients p
      ON p.id = cp.patient_id
    WHERE
      p.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR cpg.care_plan_id = $2::uuid
      )

      AND (
        $3::text IS NULL
        OR cpg.status = $3
      )

      AND (
        $4::date IS NULL
        OR cpg.target_date >= $4::date
      )

      AND (
        $5::date IS NULL
        OR cpg.target_date <= $5::date
      )

      AND (
        $6::text IS NULL
        OR cpg.description ILIKE '%' || $6 || '%'
        OR cpg.target_value ILIKE '%' || $6 || '%'
        OR cpg.outcome ILIKE '%' || $6 || '%'
      )

    ORDER BY
      cpg.target_date ASC NULLS LAST,
      cpg.created_at DESC,
      cpg.id DESC

    LIMIT $7
    OFFSET $8;
  `;

  const result =
    await query<
      CarePlanGoalRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.carePlanId ?? null,
        options.status ?? null,
        options.targetDateFrom ?? null,
        options.targetDateTo ?? null,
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

export async function updateCarePlanGoal(
  goalId: string,
  organizationId: string,
  data: UpdateCarePlanGoalDTO
): Promise<CarePlanGoalRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.description !== undefined
  ) {
    fields.push(
      `description = $${parameterIndex}`
    );
    values.push(
      data.description
    );
    parameterIndex++;
  }

  if (
    data.targetValue !== undefined
  ) {
    fields.push(
      `target_value = $${parameterIndex}`
    );
    values.push(
      data.targetValue
    );
    parameterIndex++;
  }

  if (
    data.targetDate !== undefined
  ) {
    fields.push(
      `target_date = $${parameterIndex}`
    );
    values.push(
      data.targetDate
    );
    parameterIndex++;
  }

  if (
    data.status !== undefined
  ) {
    fields.push(
      `status = $${parameterIndex}`
    );
    values.push(
      data.status
    );
    parameterIndex++;
  }

  if (
    data.outcome !== undefined
  ) {
    fields.push(
      `outcome = $${parameterIndex}`
    );
    values.push(
      data.outcome
    );
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findCarePlanGoalById(
      goalId,
      organizationId
    );
  }

  const goalIdParameter =
    parameterIndex;

  values.push(
    goalId
  );
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.care_plan_goals cpg
    SET
      ${fields.join(', ')}
    FROM hms.care_plans cp
    INNER JOIN hms.patients p
      ON p.id = cp.patient_id
    WHERE
      cpg.id = $${goalIdParameter}
      AND cpg.care_plan_id = cp.id
      AND p.organization_id = $${organizationIdParameter}
    RETURNING
      cpg.id,
      cpg.care_plan_id,
      cpg.description,
      cpg.target_value,
      cpg.target_date,
      cpg.status,
      cpg.outcome,
      cpg.created_at;
  `;

  const result =
    await query<CarePlanGoalRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteCarePlanGoal(
  goalId: string,
  organizationId: string
): Promise<CarePlanGoalRow | null> {
  const sql = `
    DELETE FROM hms.care_plan_goals cpg
    USING hms.care_plans cp,
          hms.patients p
    WHERE
      cpg.id = $1
      AND cpg.care_plan_id = cp.id
      AND cp.patient_id = p.id
      AND p.organization_id = $2
    RETURNING
      cpg.id,
      cpg.care_plan_id,
      cpg.description,
      cpg.target_value,
      cpg.target_date,
      cpg.status,
      cpg.outcome,
      cpg.created_at;
  `;

  const result =
    await query<CarePlanGoalRow>(
      sql,
      [
        goalId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}