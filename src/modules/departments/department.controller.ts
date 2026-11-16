import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service from './department.service';

export async function createDepartmentHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const facilityId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.facilityId === 'string'
        ? body.facilityId
        : null;

    const {
      organizationId,
      userId,
    } = await requirePermission(
      req,
      PERMISSIONS.DEPARTMENTS.CREATE,
      {
        facilityId,
      }
    );

    const department =
      await service.createDepartmentService(
        organizationId,
        userId,
        body
      );

    return successResponse(
      department,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchDepartmentsHandler(
  req: NextRequest
) {
  try {
    const facilityId =
      req.nextUrl.searchParams.get(
        'facilityId'
      );

    const departmentId =
      req.nextUrl.searchParams.get(
        'departmentId'
      );

    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.DEPARTMENTS.READ,
      {
        facilityId,
        departmentId,
      }
    );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchDepartmentsService(
        organizationId,
        searchParams
      );

    return successResponse(
      result.data,
      200,
      result.meta
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getDepartmentHandler(
  req: NextRequest,
  {
    departmentId,
  }: {
    departmentId: string;
  }
) {
  try {
    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.DEPARTMENTS.READ,
      {
        departmentId,
      }
    );

    const department =
      await service.getDepartmentService(
        organizationId,
        departmentId
      );

    return successResponse(
      department
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateDepartmentHandler(
  req: NextRequest,
  {
    departmentId,
  }: {
    departmentId: string;
  }
) {
  try {
    const {
      organizationId,
      userId,
    } = await requirePermission(
      req,
      PERMISSIONS.DEPARTMENTS.UPDATE,
      {
        departmentId,
      }
    );

    const body =
      await req.json();

    const department =
      await service.updateDepartmentService(
        organizationId,
        userId,
        departmentId,
        body
      );

    return successResponse(
      department
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
