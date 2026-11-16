export interface QueueEntry {
  id: string;
  queueId: string;
  patientId: string;
  appointmentId: string | null;
  encounterId: string | null;
  ticketNumber: string | null;
  priority: string | null;
  status: string;
  joinedAt: string;
  calledAt: string | null;
  serviceStartedAt: string | null;
  completedAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateQueueEntryDTO {
  queueId: string;
  patientId: string;
  appointmentId?: string | null;
  encounterId?: string | null;
  ticketNumber?: string | null;
  priority?: string | null;
  status?: string;
  joinedAt?: string;
  calledAt?: string | null;
  serviceStartedAt?: string | null;
  completedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateQueueEntryDTO {
  queueId?: string;
  patientId?: string;
  appointmentId?: string | null;
  encounterId?: string | null;
  ticketNumber?: string | null;
  priority?: string | null;
  status?: string;
  joinedAt?: string;
  calledAt?: string | null;
  serviceStartedAt?: string | null;
  completedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface QueueEntrySearchDTO {
  queueId?: string;
  patientId?: string;
  appointmentId?: string;
  encounterId?: string;
  status?: string;
  priority?: string;
  page: number;
  limit: number;
}

export interface QueueEntryListResult {
  data: QueueEntry[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}