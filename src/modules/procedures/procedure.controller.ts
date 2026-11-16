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
  from './procedure.service';

export async function createProcedureHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PROCEDURES.CREATE
      );

    const body =
      await req.json();
    const actorStaffId = await resolveActorStaffId(auth.organizationId, auth.userId);
    if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to record a procedure.');

    const procedure =
      await service.createProcedureService(
        auth.organizationId,
        { ...body, performerStaffId: actorStaffId }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'PROCEDURE_RECORDED', entityType: 'procedures', entityId: procedure.id, patientId: procedure.patientId, encounterId: procedure.encounterId ?? undefined, newValues: { status: procedure.status } });

    return successResponse(
      procedure,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchProceduresHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PROCEDURES.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchProceduresService(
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

export async function getProcedureHandler(
  req: NextRequest,
  {
    procedureId,
  }: {
    procedureId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PROCEDURES.READ
      );

    const procedure =
      await service.getProcedureService(
        auth.organizationId,
        procedureId
      );

    return successResponse(
      procedure
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateProcedureHandler(
  req: NextRequest,
  {
    procedureId,
  }: {
    procedureId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PROCEDURES.UPDATE
      );

    const body =
      await req.json();

    const procedure =
      await service.updateProcedureService(
        auth.organizationId,
        procedureId,
        { ...body, performerStaffId: undefined }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'PROCEDURE_UPDATED', entityType: 'procedures', entityId: procedure.id, patientId: procedure.patientId, encounterId: procedure.encounterId ?? undefined, newValues: { status: procedure.status } });

    return successResponse(
      procedure
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteProcedureHandler(
  req: NextRequest,
  {
    procedureId,
  }: {
    procedureId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PROCEDURES.DELETE
      );

    const procedure =
      await service.deleteProcedureService(
        auth.organizationId,
        procedureId
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'PROCEDURE_DELETED', entityType: 'procedures', entityId: procedure.id, patientId: procedure.patientId, encounterId: procedure.encounterId ?? undefined, oldValues: { status: procedure.status } });

    return successResponse(
      procedure
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
