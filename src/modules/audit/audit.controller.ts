import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { getAuditActivity, getAuditEvent } from './audit.service';

export async function getAuditActivityHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.AUDIT.READ);
    const result = await getAuditActivity(auth, req.nextUrl.searchParams);
    return successResponse(result, 200, {
      total: result.total,
      page: result.page,
      limit: result.pageSize,
      totalPages: result.totalPages,
    });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getAuditEventHandler(req: NextRequest, auditId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.AUDIT.READ);
    return successResponse(await getAuditEvent(auth, auditId));
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
