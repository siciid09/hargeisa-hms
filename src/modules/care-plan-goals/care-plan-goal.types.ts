export interface CarePlanGoal {
  id: string;
  carePlanId: string;
  description: string;
  targetValue: string | null;
  targetDate: string | null;
  status: string;
  outcome: string | null;
  createdAt: string;
}

export interface CreateCarePlanGoalDTO {
  carePlanId: string;
  description: string;
  targetValue?: string | null;
  targetDate?: string | null;
  status?: string;
  outcome?: string | null;
}

export interface UpdateCarePlanGoalDTO {
  description?: string;
  targetValue?: string | null;
  targetDate?: string | null;
  status?: string;
  outcome?: string | null;
}

export interface CarePlanGoalSearchDTO {
  carePlanId?: string;
  status?: string;
  targetDateFrom?: string;
  targetDateTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface CarePlanGoalListResult {
  data: CarePlanGoal[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}