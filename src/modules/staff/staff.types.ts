/**
 * src/modules/staff/staff.types.ts
 *
 * Type definitions for the Staff module.
 *
 * Phase 5A:
 * - app_users
 * - staff
 *
 * Phase 5B:
 * - staff_department_assignments
 */

export interface AppUserRow {
  id: string;
  auth_user_id: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  last_login_at: Date | null;
  locale: string | null;
  metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

/**
 * Raw PostgreSQL row from hms.staff.
 */
export interface StaffRow {
  id: string;
  organization_id: string;
  user_id: string | null;
  employee_number: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  display_name: string | null;
  sex_at_birth: string | null;
  date_of_birth: Date | null;
  phone: string | null;
  email: string | null;
  national_id: string | null;
  passport_number: string | null;
  hire_date: Date | null;
  termination_date: Date | null;
  employment_status: string;
  professional_title: string | null;
  license_number: string | null;
  license_expiry_date: Date | null;
  metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

/**
 * API/domain representation of a Staff member.
 */
export interface Staff {
  id: string;
  organizationId: string;
  userId: string | null;
  employeeNumber: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string | null;
  displayName: string | null;
  sexAtBirth: string | null;
  dateOfBirth: string | null;
  phone: string | null;
  email: string | null;
  nationalId: string | null;
  passportNumber: string | null;
  hireDate: string | null;
  terminationDate: string | null;
  employmentStatus: string;
  professionalTitle: string | null;
  licenseNumber: string | null;
  licenseExpiryDate: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * DTO used when creating Staff.
 *
 * organization_id is intentionally absent because it
 * comes from the verified authentication context.
 *
 * user_id is intentionally absent until Phase 5C.
 */
export interface CreateStaffDTO {
  employeeNumber?: string | null;
  firstName: string;
  middleName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
  sexAtBirth?: string | null;
  dateOfBirth?: string | null;
  phone?: string | null;
  email?: string | null;
  nationalId?: string | null;
  passportNumber?: string | null;
  hireDate?: string | null;
  employmentStatus?: string;
  professionalTitle?: string | null;
  licenseNumber?: string | null;
  licenseExpiryDate?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * DTO used when updating Staff.
 */
export type UpdateStaffDTO = Partial<CreateStaffDTO> & {
  terminationDate?: string | null;
};

/**
 * Search/filter parameters for Staff.
 */
export interface StaffSearchParams {
  q?: string;
  employmentStatus?: string;
  page?: number;
  limit?: number;
}

/**
 * Paginated Staff result.
 */
export interface StaffListResult {
  data: Staff[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

/**
 * Raw PostgreSQL row from
 * hms.staff_department_assignments.
 */
export interface StaffDepartmentAssignmentRow {
  id: string;
  staff_id: string;
  department_id: string;
  job_title: string | null;
  is_primary: boolean;
  starts_at: Date | null;
  ends_at: Date | null;
  active: boolean;
  created_at: Date;
}

/**
 * API/domain representation of a department assignment.
 */
export interface StaffDepartmentAssignment {
  id: string;
  staff_id: string;
  department_id: string;
  job_title: string | null;
  is_primary: boolean;
  starts_at: string | null;
  ends_at: string | null;
  active: boolean;
  created_at: string;
}

/**
 * DTO for creating a department assignment.
 *
 * staff_id is supplied by the route/service and therefore
 * intentionally does not come from the client payload.
 */
export interface CreateStaffDepartmentAssignmentDTO {
  staff_id: string;
  department_id: string;
  job_title?: string | null;
  is_primary?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  active?: boolean;
}

/**
 * DTO for updating a department assignment.
 *
 * staff_id is never changed through this DTO.
 */
export interface UpdateStaffDepartmentAssignmentDTO {
  department_id?: string;
  job_title?: string | null;
  is_primary?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  active?: boolean;
}