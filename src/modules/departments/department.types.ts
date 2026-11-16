export interface Department {
  id: string;
  facilityId: string;
  parentDepartmentId: string | null;

  code: string;
  name: string;
  departmentType: string | null;
  description: string | null;

  active: boolean;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreateDepartmentDTO {
  facilityId: string;
  parentDepartmentId?: string | null;

  code: string;
  name: string;
  departmentType?: string | null;
  description?: string | null;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

export interface UpdateDepartmentDTO {
  parentDepartmentId?: string | null;

  code?: string;
  name?: string;
  departmentType?: string | null;
  description?: string | null;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

export interface DepartmentSearchDTO {
  facilityId?: string;
  parentDepartmentId?: string | null;
  departmentType?: string;
  active?: boolean;
  q?: string;

  page: number;
  limit: number;
}

export interface DepartmentListResult {
  data: Department[];

  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}