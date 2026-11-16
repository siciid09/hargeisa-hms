export type NursingTaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export type NursingTaskStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export interface NursingTask {
  id: string;
  patientId: string;
  encounterId: string | null;
  assignedToStaffId: string | null;
  createdByStaffId: string | null;
  taskType: string;
  description: string;
  priority: NursingTaskPriority | string | null;
  status: NursingTaskStatus | string;
  dueAt: string | null;
  completedAt: string | null;
  resultNote: string | null;
  createdAt: string;
}

export interface CreateNursingTaskDto {
  patientId: string;
  encounterId?: string | null;
  assignedToStaffId?: string | null;
  createdByStaffId?: string | null;
  taskType: string;
  description: string;
  priority?: NursingTaskPriority | string | null;
  status?: NursingTaskStatus;
  dueAt?: string | null;
  completedAt?: string | null;
  resultNote?: string | null;
}

export interface UpdateNursingTaskDto {
  patientId?: string;
  encounterId?: string | null;
  assignedToStaffId?: string | null;
  createdByStaffId?: string | null;
  taskType?: string;
  description?: string;
  priority?: NursingTaskPriority | string | null;
  status?: NursingTaskStatus;
  dueAt?: string | null;
  completedAt?: string | null;
  resultNote?: string | null;
}

export interface SearchNursingTasksDto {
  patientId?: string;
  encounterId?: string;
  assignedToStaffId?: string;
  createdByStaffId?: string;
  status?: NursingTaskStatus | string;
  priority?: NursingTaskPriority | string;
  taskType?: string;
  limit?: number;
  offset?: number;
}

export interface NursingTaskListResult {
  data: NursingTask[];
  meta: {
    total: number;
    limit: number;
    offset: number;
  };
}