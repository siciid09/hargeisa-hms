import { NextRequest } from 'next/server';
import { requireAllPermissions, requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import * as service from './provider.service';

export async function searchProvidersHandler(req: NextRequest) {
  try {
    const { organizationId } = await requireAllPermissions(req, [
      PERMISSIONS.STAFF.READ,
      PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ,
      PERMISSIONS.DEPARTMENTS.READ,
      PERMISSIONS.FACILITIES.READ,
    ]);
    const departmentId = req.nextUrl.searchParams.get('departmentId');
    const facilityId = req.nextUrl.searchParams.get('facilityId');
    if (departmentId) await requirePermission(req, PERMISSIONS.DEPARTMENTS.READ, { departmentId });
    if (facilityId) await requirePermission(req, PERMISSIONS.FACILITIES.READ, { facilityId });
    const result = await service.searchProvidersService(organizationId, Object.fromEntries(req.nextUrl.searchParams.entries()));
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) { return errorResponse(error); }
}

export async function getProviderFiltersHandler(req: NextRequest) {
  try {
    const { organizationId } = await requireAllPermissions(req, [
      PERMISSIONS.STAFF.READ,
      PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ,
      PERMISSIONS.DEPARTMENTS.READ,
      PERMISSIONS.FACILITIES.READ,
    ]);
    return successResponse(await service.getProviderFiltersService(organizationId));
  } catch (error: unknown) { return errorResponse(error); }
}

export async function createProviderHandler(req: NextRequest) {
  try {
    const { organizationId, userId } = await requireAllPermissions(req, [
      PERMISSIONS.STAFF.CREATE,
      PERMISSIONS.STAFF.READ,
      PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ,
      PERMISSIONS.DEPARTMENTS.READ,
      PERMISSIONS.FACILITIES.READ,
    ]);
    const provider = await service.createProviderService(organizationId, userId, await req.json());
    return successResponse(provider, 201);
  } catch (error: unknown) { return errorResponse(error); }
}

export async function getProviderHandler(req: NextRequest, providerId: string) {
  try {
    const { organizationId } = await requireAllPermissions(req, [
      PERMISSIONS.STAFF.READ,
      PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ,
      PERMISSIONS.DEPARTMENTS.READ,
      PERMISSIONS.FACILITIES.READ,
    ]);
    return successResponse(await service.getProviderService(organizationId, providerId));
  } catch (error: unknown) { return errorResponse(error); }
}

export async function updateProviderHandler(req: NextRequest, providerId: string) {
  try {
    const { organizationId, userId } = await requireAllPermissions(req, [
      PERMISSIONS.STAFF.UPDATE,
      PERMISSIONS.STAFF.READ,
      PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ,
      PERMISSIONS.DEPARTMENTS.READ,
      PERMISSIONS.FACILITIES.READ,
    ]);
    return successResponse(await service.updateProviderService(organizationId, userId, providerId, await req.json()));
  } catch (error: unknown) { return errorResponse(error); }
}
