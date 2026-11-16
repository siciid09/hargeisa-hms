import type { Provider, ProviderRow } from './provider.types';

export function mapProviderRow(row: ProviderRow): Provider {
  return {
    id: row.id,
    organizationId: row.organization_id,
    employeeNumber: row.employee_number,
    firstName: row.first_name,
    middleName: row.middle_name,
    lastName: row.last_name,
    displayName: row.display_name,
    phone: row.phone,
    email: row.email,
    employmentStatus: row.employment_status,
    professionalTitle: row.professional_title,
    licenseNumber: row.license_number,
    licenseExpiryDate: row.license_expiry_date?.toISOString().slice(0, 10) ?? null,
    departments: row.departments ?? [],
    scheduleCount: row.schedule_count,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
