export interface EncounterParticipant {
  id: string;
  encounterId: string;
  staffId: string;
  participantRole: string;
  startsAt: string | null;
  endsAt: string | null;
  isPrimary: boolean;
}

export interface CreateEncounterParticipantDTO {
  encounterId: string;
  staffId: string;
  participantRole: string;
  startsAt?: string | null;
  endsAt?: string | null;
  isPrimary?: boolean;
}

export interface UpdateEncounterParticipantDTO {
  staffId?: string;
  participantRole?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  isPrimary?: boolean;
}

export interface EncounterParticipantSearchDTO {
  encounterId?: string;
  staffId?: string;
  participantRole?: string;
  isPrimary?: boolean;
  page: number;
  limit: number;
}

export interface EncounterParticipantListResult {
  data: EncounterParticipant[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}