export interface Queue {
  id: string;
  facilityId: string;
  departmentId: string | null;
  locationId: string | null;
  name: string;
  active: boolean;
  servicePoint: string | null;
  facilityName?: string | null;
  departmentName?: string | null;
  locationName?: string | null;
}

export interface CreateQueueDTO {
  facilityId: string;
  departmentId?: string | null;
  locationId?: string | null;
  name: string;
  active?: boolean;
  servicePoint?: string | null;
}

export interface UpdateQueueDTO {
  facilityId?: string;
  departmentId?: string | null;
  locationId?: string | null;
  name?: string;
  active?: boolean;
  servicePoint?: string | null;
}

export interface QueueSearchDTO {
  facilityId?: string;
  departmentId?: string;
  locationId?: string;
  active?: boolean;
  servicePoint?: string;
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