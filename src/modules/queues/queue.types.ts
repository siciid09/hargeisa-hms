export interface Queue {
  id: string;
  facilityId: string;
  departmentId: string | null;
  locationId: string | null;
  name: string;
  active: boolean;
}

export interface CreateQueueDTO {
  facilityId: string;
  departmentId?: string | null;
  locationId?: string | null;
  name: string;
  active?: boolean;
}

export interface UpdateQueueDTO {
  facilityId?: string;
  departmentId?: string | null;
  locationId?: string | null;
  name?: string;
  active?: boolean;
}

export interface QueueSearchDTO {
  facilityId?: string;
  departmentId?: string;
  locationId?: string;
  active?: boolean;
  q?: string;
  page: number;
  limit: number;
}

export interface QueueListResult {
  data: Queue[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}