export interface ProviderDepartment {
  id: string;
  name: string;
  jobTitle: string | null;
  isPrimary: boolean;
  facilityId: string;
  facilityName: string;
}

export interface ProviderRow {
  id: string;
  organization_id: string;
  employee_number: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  display_name: string | null;
  phone: string | null;
  email: string | null;
  employment_status: string;
  professional_title: string | null;
  license_number: string | null;
  license_expiry_date: Date | null;
  departments: ProviderDepartment[];
  schedule_count: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface Provider {
  id: string;
  organizationId: string;
  employeeNumber: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string | null;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  employmentStatus: string;
  professionalTitle: string | null;
  licenseNumber: string | null;
  licenseExpiryDate: string | null;
  departments: ProviderDepartment[];
  scheduleCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderSearchParams {
  q?: string;
  departmentId?: string;
  facilityId?: string;
  employmentStatus?: string;
  page: number;
  limit: number;
}

export interface ProviderListResult {
  data: Provider[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface ProviderWriteDTO {
  employeeNumber?: string | null;
  firstName?: string;
  middleName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
  phone?: string | null;
  email?: string | null;
  employmentStatus?: string;
  professionalTitle?: string | null;
  licenseNumber?: string | null;
  licenseExpiryDate?: string | null;
}
