import { NextRequest } from 'next/server';

import { requirePermission } from '@/lib/authorization';
import { ForbiddenError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';

import * as service from './organization.service';

export async function createOrganizationHandler(req: NextRequest) {
  try {
    await requirePermission(req, PERMISSIONS.ORGANIZATIONS.CREATE);
    const body = await req.json();
    const organization = await service.createOrganizationService(body);
    return successResponse(organization, 201);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchOrganizationsHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.READ);
    const searchParams = Object.fromEntries(req.nextUrl.searchParams.entries());
    const result = await service.searchOrganizationsService(auth.organizationId, searchParams);
    return successResponse(result.data, 200, result.meta);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getCurrentOrganizationHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.READ);
    const organization = await service.getOrganizationService(auth.organizationId);
    return successResponse(organization);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateCurrentOrganizationHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE);
    const body = await req.json();
    const organization = await service.updateOrganizationService(
      auth.organizationId,
      auth.userId,
      body
    );
    return successResponse(organization);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getOrganizationHandler(
  req: NextRequest,
  { organizationId }: { organizationId: string }
) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.READ);
    if (auth.organizationId !== organizationId) {
      throw new ForbiddenError('You cannot access another organization.');
    }
    const organization = await service.getOrganizationService(auth.organizationId);
    return successResponse(organization);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateOrganizationHandler(
  req: NextRequest,
  { organizationId }: { organizationId: string }
) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ORGANIZATIONS.UPDATE);
    if (auth.organizationId !== organizationId) {
      throw new ForbiddenError('You cannot modify another organization.');
    }
    const body = await req.json();
    const organization = await service.updateOrganizationService(
      auth.organizationId,
      auth.userId,
      body
    );
    return successResponse(organization);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
