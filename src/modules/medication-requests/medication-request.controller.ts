import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  errorResponse,
  successResponse,
} from '@/lib/response';
import { ConflictError, ForbiddenError, ValidationError } from '@/lib/errors';
import { recordAuditEvent, resolveActorStaffId } from '@/modules/audit/audit.writer';

import {
  createMedicationRequestService,
  getMedicationRequestService,
  searchMedicationRequestsService,
  updateMedicationRequestService,
} from './medication-request.service';

import type {
  CreateMedicationRequestDto,
  UpdateMedicationRequestDto,
} from './medication-request.types';

export async function createMedicationRequestHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_REQUESTS.CREATE
      );

    const body =
      (await req.json()) as CreateMedicationRequestDto;
    const actorStaffId = await resolveActorStaffId(auth.organizationId, auth.userId);
    if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to request medication.');

    const result =
      await createMedicationRequestService(
        auth.organizationId,
        { ...body, requestedByStaffId: actorStaffId }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'MEDICATION_REQUEST_CREATED', entityType: 'medication_requests', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, newValues: { status: result.status, intent: result.intent } });

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchMedicationRequestsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_REQUESTS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      medicationId:
        url.searchParams.get(
          'medicationId'
        ) ?? undefined,

      prescriptionNumber:
        url.searchParams.get(
          'prescriptionNumber'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      intent:
        url.searchParams.get(
          'intent'
        ) ?? undefined,

      priority:
        url.searchParams.get(
          'priority'
        ) ?? undefined,

      requestedByStaffId:
        url.searchParams.get(
          'requestedByStaffId'
        ) ?? undefined,

      asNeeded:
        url.searchParams.get(
          'asNeeded'
        ) ?? undefined,

      limit:
        url.searchParams.get(
          'limit'
        ) ?? undefined,

      offset:
        url.searchParams.get(
          'offset'
        ) ?? undefined,
    };

    const result =
      await searchMedicationRequestsService(
        auth.organizationId,
        input
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getMedicationRequestHandler(
  req: NextRequest,
  medicationRequestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_REQUESTS.READ
      );

    const result =
      await getMedicationRequestService(
        auth.organizationId,
        medicationRequestId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateMedicationRequestHandler(
  req: NextRequest,
  medicationRequestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_REQUESTS.UPDATE
      );

    const body =
      (await req.json()) as UpdateMedicationRequestDto;

    const existing = await getMedicationRequestService(auth.organizationId, medicationRequestId);
    if (body.status === 'cancelled' || body.status === 'stopped') {
      throw new ValidationError('Use the dedicated cancel or discontinue action to end a medication request.');
    }
    if ((existing.status === 'cancelled' || existing.status === 'stopped') && body.status !== undefined && body.status !== existing.status) {
      throw new ConflictError('Cancelled or discontinued medication requests cannot be reactivated or switched to another terminal status.');
    }
    if (body.discontinuedAt !== undefined || body.discontinuedByStaffId !== undefined || body.discontinuationReason !== undefined) {
      throw new ValidationError('Discontinuation details can only be recorded through the dedicated cancel or discontinue action.');
    }

    const result =
      await updateMedicationRequestService(
        auth.organizationId,
        medicationRequestId,
        { ...body, requestedByStaffId: undefined }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'MEDICATION_REQUEST_UPDATED', entityType: 'medication_requests', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, newValues: { status: result.status, intent: result.intent } });

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function transitionMedicationRequestHandler(req: NextRequest, medicationRequestId: string) {
  try {
    const body = await req.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new ValidationError('A medication request transition is required.');
    }

    const input = body as Record<string, unknown>;
    const status = input.status;
    if (status !== 'cancelled' && status !== 'stopped') {
      throw new ValidationError('Choose whether to cancel or discontinue the medication request.');
    }
    if (Object.keys(input).some((key) => key !== 'status' && key !== 'discontinuationReason')) {
      throw new ValidationError('Only the transition status and reason can be submitted for this action.');
    }

    const auth = await requirePermission(
      req,
      status === 'cancelled' ? PERMISSIONS.MEDICATION_REQUESTS.CANCEL : PERMISSIONS.MEDICATION_REQUESTS.DISCONTINUE
    );
    const existing = await getMedicationRequestService(auth.organizationId, medicationRequestId);
    if (existing.status === 'cancelled' || existing.status === 'stopped' || existing.status === 'completed') {
      throw new ConflictError('Only active or on-hold medication requests can be cancelled or discontinued.');
    }

    const actorStaffId = await resolveActorStaffId(auth.organizationId, auth.userId);
    if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to end a medication request.');

    const result = await updateMedicationRequestService(auth.organizationId, medicationRequestId, {
      status,
      discontinuedAt: new Date().toISOString(),
      discontinuedByStaffId: actorStaffId,
      discontinuationReason: input.discontinuationReason,
    });

    await recordAuditEvent({
      organizationId: auth.organizationId,
      authUserId: auth.userId,
      action: status === 'cancelled' ? 'MEDICATION_REQUEST_CANCELLED' : 'MEDICATION_REQUEST_DISCONTINUED',
      entityType: 'medication_requests',
      entityId: result.id,
      patientId: result.patientId,
      encounterId: result.encounterId ?? undefined,
      oldValues: { status: existing.status },
      newValues: { status: result.status, discontinuationReason: result.discontinuationReason },
    });

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}
