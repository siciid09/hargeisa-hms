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
import { ForbiddenError } from '@/lib/errors';
import { recordAuditEvent, resolveActorStaffId } from '@/modules/audit/audit.writer';

import * as service
  from './condition.service';

export async function createConditionHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CONDITIONS.CREATE
      );

    const body =
      await req.json();
    const actorStaffId = await resolveActorStaffId(auth.organizationId, auth.userId);
    if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to record a condition.');

    const condition =
      await service.createConditionService(
        auth.organizationId,
        { ...body, diagnosedBy: actorStaffId }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'CONDITION_RECORDED', entityType: 'conditions', entityId: condition.id, patientId: condition.patientId, encounterId: condition.encounterId ?? undefined, newValues: { clinicalStatus: condition.clinicalStatus, verificationStatus: condition.verificationStatus } });

    return successResponse(
      condition,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchConditionsHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CONDITIONS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchConditionsService(
        auth.organizationId,
        searchParams,
        routePatientId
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

export async function getConditionHandler(
  req: NextRequest,
  {
    conditionId,
  }: {
    conditionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CONDITIONS.READ
      );

    const condition =
      await service.getConditionService(
        auth.organizationId,
        conditionId
      );

    return successResponse(
      condition
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateConditionHandler(
  req: NextRequest,
  {
    conditionId,
  }: {
    conditionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CONDITIONS.UPDATE
      );

    const body =
      await req.json();

    const condition =
      await service.updateConditionService(
        auth.organizationId,
        conditionId,
        { ...body, diagnosedBy: undefined }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'CONDITION_UPDATED', entityType: 'conditions', entityId: condition.id, patientId: condition.patientId, encounterId: condition.encounterId ?? undefined, newValues: { clinicalStatus: condition.clinicalStatus, verificationStatus: condition.verificationStatus } });

    return successResponse(
      condition
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteConditionHandler(
  req: NextRequest,
  {
    conditionId,
  }: {
    conditionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CONDITIONS.DELETE
      );

    const condition =
      await service.deleteConditionService(
        auth.organizationId,
        conditionId
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'CONDITION_DELETED', entityType: 'conditions', entityId: condition.id, patientId: condition.patientId, encounterId: condition.encounterId ?? undefined, oldValues: { clinicalStatus: condition.clinicalStatus, verificationStatus: condition.verificationStatus } });

    return successResponse(
      condition
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
