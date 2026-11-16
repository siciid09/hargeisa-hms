import { NextRequest } from 'next/server';

import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service from './staff.service';

export async function createStaffHandler(
  req: NextRequest
) {
  try {
    const { organizationId, userId } = await requirePermission(req, PERMISSIONS.STAFF.CREATE);

    const body = await req.json();

    const staff =
      await service.createStaffService(organizationId, userId, body);

    return successResponse(
      staff,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchStaffHandler(
  req: NextRequest
) {
  try {
    const { organizationId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchStaffService(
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

export async function getStaffHandler(
  req: NextRequest,
  { staffId }: { staffId: string }
) {
  try {
    const { organizationId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.READ
      );

    const staff =
      await service.getStaffByIdService(
        organizationId,
        staffId
      );

    return successResponse(staff);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateStaffHandler(
  req: NextRequest,
  { staffId }: { staffId: string }
) {
  try {
    const { organizationId, userId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.UPDATE
      );

    const body = await req.json();

    const staff =
      await service.updateStaffService(
        organizationId,
        userId,
        staffId,
        body
      );

    return successResponse(staff);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function addDepartmentAssignmentHandler(
  req: NextRequest,
  { staffId }: { staffId: string }
) {
  try {
    const { organizationId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_MANAGE
      );

    const body = await req.json();

    const assignment =
      await service.addDepartmentAssignmentService(
        organizationId,
        staffId,
        body
      );

    return successResponse(
      assignment,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getDepartmentAssignmentsHandler(
  req: NextRequest,
  { staffId }: { staffId: string }
) {
  try {
    const { organizationId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ
      );

    const assignments =
      await service.getDepartmentAssignmentsService(
        organizationId,
        staffId
      );

    return successResponse(
      assignments
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateDepartmentAssignmentHandler(
  req: NextRequest,
  {
    staffId,
    assignmentId,
  }: {
    staffId: string;
    assignmentId: string;
  }
) {
  try {
    const { organizationId } =
      await requirePermission(
        req,
        PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_MANAGE
      );

    const body = await req.json();

    const assignment =
      await service.updateDepartmentAssignmentService(
        organizationId,
        staffId,
        assignmentId,
        body
      );

    return successResponse(
      assignment
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getStaffActivityHandler(
  req: NextRequest,
  { staffId }: { staffId: string }
) {
  try {
    const { organizationId } = await requirePermission(req, PERMISSIONS.STAFF.READ);
    await service.getStaffByIdService(organizationId, staffId);
    const rows = await service.getStaffActivityService(organizationId, staffId);
    return successResponse(rows.map((row) => ({
      id: row.id,
      action: row.action,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    })));
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getStaffRolesHandler(req: NextRequest, { staffId }: { staffId: string }) {
  try {
    const { organizationId } = await requirePermission(req, PERMISSIONS.STAFF.READ);
    await requirePermission(req, PERMISSIONS.USERS.ROLE_READ);
    await service.getStaffByIdService(organizationId, staffId);
    const rows = await service.getStaffRolesService(organizationId, staffId);
    return successResponse(rows.map(({ role_id, role_name, role_code, facility_id, department_id }) => ({
      roleId: role_id,
      name: role_name,
      code: role_code,
      facilityId: facility_id,
      departmentId: department_id,
    })));
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
