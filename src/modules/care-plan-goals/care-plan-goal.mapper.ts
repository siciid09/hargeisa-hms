import type {
  CarePlanGoal,
} from './care-plan-goal.types';

export interface CarePlanGoalRow {
  id: string;
  care_plan_id: string;
  description: string;
  target_value: string | null;
  target_date: string | Date | null;
  status: string;
  outcome: string | null;
  created_at: string | Date;
}

function mapDateValue(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value
      .toISOString()
      .slice(0, 10);
  }

  return value;
}

function mapCreatedAt(
  value: string | Date
): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapCarePlanGoalRowToDomain(
  row: CarePlanGoalRow
): CarePlanGoal {
  return {
    id:
      row.id,

    carePlanId:
      row.care_plan_id,

    description:
      row.description,

    targetValue:
      row.target_value,

    targetDate:
      mapDateValue(
        row.target_date
      ),

    status:
      row.status,

    outcome:
      row.outcome,

    createdAt:
      mapCreatedAt(
        row.created_at
      ),
  };
}

export const mapCarePlanGoalRowToCarePlanGoal =
  mapCarePlanGoalRowToDomain;