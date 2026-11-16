/**
 * src/modules/staff/staff.mapper.ts
 *
 * Converts PostgreSQL rows into API/domain objects.
 *
 * No database queries.
 * No business logic.
 */

import {
  Staff,
  StaffDepartmentAssignment,
  StaffDepartmentAssignmentRow,
  StaffRow,
} from './staff.types';

/**
 * Converts a nullable PostgreSQL Date into
 * an ISO date string (YYYY-MM-DD).
 */
function mapDateOnly(
  value: Date | null
): string | null {
  return value
    ? value.toISOString().split('T')[0]
    : null;
}

/**
 * Converts a nullable PostgreSQL Date into
 * an ISO timestamp string.
 */
function mapDateTime(
  value: Date | null
): string | null {
  return value
    ? value.toISOString()
    : null;
}

/**
 * Maps hms.staff → Staff API model.
 */
export function mapStaffRowToStaff(
  row: StaffRow
): Staff {
  return {
    id: row.id,
    organizationId: row.organization_id,
    userId: row.user_id,

    employeeNumber:
      row.employee_number,

    firstName:
      row.first_name,

    middleName:
      row.middle_name,

    lastName:
      row.last_name,

    displayName:
      row.display_name,

    sexAtBirth:
      row.sex_at_birth,

    dateOfBirth:
      mapDateOnly(row.date_of_birth),

    phone:
      row.phone,

    email:
      row.email,

    nationalId:
      row.national_id,

    passportNumber:
      row.passport_number,

    hireDate:
      mapDateOnly(row.hire_date),

    terminationDate:
      mapDateOnly(row.termination_date),

    employmentStatus:
      row.employment_status,

    professionalTitle:
      row.professional_title,

    licenseNumber:
      row.license_number,

    licenseExpiryDate:
      mapDateOnly(row.license_expiry_date),

    metadata:
      row.metadata ?? {},

    createdAt:
      row.created_at.toISOString(),

    updatedAt:
      row.updated_at.toISOString(),
  };
}

/**
 * Maps hms.staff_department_assignments
 * → StaffDepartmentAssignment API model.
 */
export function mapStaffDepartmentAssignmentRowToDomain(
  row: StaffDepartmentAssignmentRow
): StaffDepartmentAssignment {
  return {
    id: row.id,

    staff_id:
      row.staff_id,

    department_id:
      row.department_id,

    job_title:
      row.job_title,

    is_primary:
      row.is_primary,

    starts_at:
      mapDateTime(row.starts_at),

    ends_at:
      mapDateTime(row.ends_at),

    active:
      row.active,

    created_at:
      row.created_at.toISOString(),
  };
}