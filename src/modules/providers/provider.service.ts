import { NotFoundError, ValidationError } from '@/lib/errors';
import { createStaffService, updateStaffService } from '@/modules/staff/staff.service';
import { mapProviderRow } from './provider.mapper';
import * as repository from './provider.repository';
import { createProviderSchema, providerSearchSchema, updateProviderSchema } from './provider.validation';
import type { Provider, ProviderListResult } from './provider.types';

export async function searchProvidersService(organizationId: string, input: unknown): Promise<ProviderListResult> {
  const parsed = providerSearchSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid provider search parameters.', parsed.error.issues);
  const { q, departmentId, facilityId, employmentStatus, page, limit } = parsed.data;

  if (departmentId && !(await repository.departmentBelongsToOrganization(departmentId, organizationId))) {
    throw new NotFoundError('Department was not found in this organization.');
  }
  if (facilityId && !(await repository.facilityBelongsToOrganization(facilityId, organizationId))) {
    throw new NotFoundError('Facility was not found in this organization.');
  }

  const result = await repository.searchProviders(organizationId, { q, departmentId, facilityId, employmentStatus }, limit, (page - 1) * limit);
  return {
    data: result.rows.map(mapProviderRow),
    meta: { total: result.total, page, limit, totalPages: Math.ceil(result.total / limit) },
  };
}

export async function getProviderService(organizationId: string, providerId: string): Promise<Provider> {
  const row = await repository.findProvider(organizationId, providerId);
  if (!row) throw new NotFoundError(`Provider '${providerId}' was not found in this organization.`);
  return mapProviderRow(row);
}

export async function getProviderFiltersService(organizationId: string) {
  return repository.getProviderFilters(organizationId);
}

export async function createProviderService(organizationId: string, authUserId: string, input: unknown): Promise<Provider> {
  const parsed = createProviderSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid provider data.', parsed.error.issues);
  const staff = await createStaffService(organizationId, authUserId, parsed.data);
  return getProviderService(organizationId, staff.id);
}

export async function updateProviderService(organizationId: string, authUserId: string, providerId: string, input: unknown): Promise<Provider> {
  const parsed = updateProviderSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError('Invalid provider update data.', parsed.error.issues);
  const existing = await repository.findProvider(organizationId, providerId);
  if (!existing) throw new NotFoundError(`Provider '${providerId}' was not found in this organization.`);

  const nextTitle = parsed.data.professionalTitle === undefined ? existing.professional_title : parsed.data.professionalTitle;
  const nextLicense = parsed.data.licenseNumber === undefined ? existing.license_number : parsed.data.licenseNumber;
  if (!nextTitle?.trim() && !nextLicense?.trim()) {
    throw new ValidationError('A provider must retain a professional title or license number.');
  }

  await updateStaffService(organizationId, authUserId, providerId, parsed.data);
  return getProviderService(organizationId, providerId);
}
