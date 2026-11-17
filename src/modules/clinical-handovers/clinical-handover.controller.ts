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
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { recordAuditEvent, resolveActorStaffId } from '@/modules/audit/audit.writer';

import {
  createClinicalHandoverService,
  deleteClinicalHandoverService,
  getClinicalHandoverService,
  searchClinicalHandoversService,
  updateClinicalHandoverService,
} from './clinical-handover.service';

import {
  CreateClinicalHandoverDto,
  UpdateClinicalHandoverDto,
} from './clinical-handover.types';

/**
 * Acknowledgement is recipient-only and audited
 * (POST /api/v1/nursing/handovers/{id}/acknowledgement); it can't be set or cleared here.
 */
function rejectAcknowledgementField(body: unknown) {
  if (body && typeof body === 'object' && 'acknowledgedAt' in body) {
    throw new ValidationError(
      'Handovers are acknowledged by their recipient through POST /api/v1/nursing/handovers/{id}/acknowledgement.'
    );
  }
}

export async function createClinicalHandoverHandler(
  req: NextRequest
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.CLINICAL_HANDOVERS.CREATE
    );

    const body =
      (await req.json()) as CreateClinicalHandoverDto;
    rejectAcknowledgementField(body);
    if (typeof body.handoverType === 'string' && body.handoverType.toLowerCase().startsWith('nursing')) {
      throw new ForbiddenError('Use the audited Nursing handover workflow for Nursing handovers.');
    }
    const actorStaffId = await resolveActorStaffId(auth.organizationId, auth.userId);
    if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to send a clinical handover.');

    const result =
      await createClinicalHandoverService(
        auth.organizationId,
        { ...body, fromStaffId: actorStaffId }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'CLINICAL_HANDOVER_CREATED', entityType: 'clinical_handovers', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, newValues: { handoverType: result.handoverType } });

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchClinicalHandoversHandler(
  req: NextRequest
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.CLINICAL_HANDOVERS.READ
    );

    const url = new URL(req.url);

    const limitParam =
      url.searchParams.get('limit');

    const offsetParam =
      url.searchParams.get('offset');

    const acknowledgedParam =
      url.searchParams.get('acknowledged');

    const input = {
      patientId:
        url.searchParams.get('patientId') ??
        undefined,

      encounterId:
        url.searchParams.get('encounterId') ??
        undefined,

      departmentId:
        url.searchParams.get('departmentId') ??
        undefined,

      fromStaffId:
        url.searchParams.get('fromStaffId') ??
        undefined,

      toStaffId:
        url.searchParams.get('toStaffId') ??
        undefined,

      handoverType:
        url.searchParams.get('handoverType') ??
        undefined,

      acknowledged:
        acknowledgedParam === 'true'
          ? true
          : acknowledgedParam === 'false'
            ? false
            : undefined,

      limit:
        limitParam !== null
          ? Number(limitParam)
          : undefined,

      offset:
        offsetParam !== null
          ? Number(offsetParam)
          : undefined,
    };

    const result =
      await searchClinicalHandoversService(
        auth.organizationId,
        input
      );

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getClinicalHandoverHandler(
  req: NextRequest,
  clinicalHandoverId: string
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.CLINICAL_HANDOVERS.READ
    );

    const result =
      await getClinicalHandoverService(
        auth.organizationId,
        clinicalHandoverId
      );

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateClinicalHandoverHandler(
  req: NextRequest,
  clinicalHandoverId: string
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.CLINICAL_HANDOVERS.UPDATE
    );

    const body =
      (await req.json()) as UpdateClinicalHandoverDto;
    rejectAcknowledgementField(body);
    const existing = await getClinicalHandoverService(auth.organizationId,clinicalHandoverId);
    if (existing.acknowledgedAt && body.toStaffId !== undefined && body.toStaffId !== existing.toStaffId) {
      throw new ValidationError('An acknowledged handover cannot be reassigned to another recipient.');
    }
    if (existing.handoverType.toLowerCase().startsWith('nursing') || body.handoverType?.toLowerCase().startsWith('nursing')) {
      throw new ForbiddenError('Use the audited Nursing handover workflow to change a Nursing handover.');
    }

    const result =
      await updateClinicalHandoverService(
        auth.organizationId,
        clinicalHandoverId,
        { ...body, fromStaffId: undefined }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'CLINICAL_HANDOVER_UPDATED', entityType: 'clinical_handovers', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, newValues: { handoverType: result.handoverType } });

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteClinicalHandoverHandler(
  req: NextRequest,
  clinicalHandoverId: string
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.CLINICAL_HANDOVERS.DELETE
    );

    const existing = await getClinicalHandoverService(auth.organizationId, clinicalHandoverId);
    if (existing.handoverType.toLowerCase().startsWith('nursing')) {
      throw new ForbiddenError('Nursing handovers must be retained and acknowledged through the audited Nursing workflow.');
    }
    await deleteClinicalHandoverService(
      auth.organizationId,
      clinicalHandoverId
    );
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'CLINICAL_HANDOVER_DELETED', entityType: 'clinical_handovers', entityId: existing.id, patientId: existing.patientId, encounterId: existing.encounterId ?? undefined, oldValues: { handoverType: existing.handoverType } });

    return successResponse({
      deleted: true,
      id: clinicalHandoverId,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
