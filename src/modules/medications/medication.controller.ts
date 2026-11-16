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
import { recordAuditEvent } from '@/modules/audit/audit.writer';

import {
  createMedicationService,
  getMedicationService,
  searchMedicationsService,
  updateMedicationService,
} from './medication.service';

import type {
  CreateMedicationDto,
  UpdateMedicationDto,
} from './medication.types';

export async function createMedicationHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATIONS.CREATE
      );

    const body =
      (await req.json()) as CreateMedicationDto;

    const result =
      await createMedicationService(
        auth.organizationId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'MEDICATION_CATALOG_ITEM_CREATED', entityType: 'medications', entityId: result.id, newValues: { active: result.active } });

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchMedicationsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATIONS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      code:
        url.searchParams.get(
          'code'
        ) ?? undefined,

      genericName:
        url.searchParams.get(
          'genericName'
        ) ?? undefined,

      brandName:
        url.searchParams.get(
          'brandName'
        ) ?? undefined,

      dosageForm:
        url.searchParams.get(
          'dosageForm'
        ) ?? undefined,

      route:
        url.searchParams.get(
          'route'
        ) ?? undefined,

      controlledClass:
        url.searchParams.get(
          'controlledClass'
        ) ?? undefined,

      active:
        url.searchParams.get(
          'active'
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
      await searchMedicationsService(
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

export async function getMedicationHandler(
  req: NextRequest,
  medicationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATIONS.READ
      );

    const result =
      await getMedicationService(
        auth.organizationId,
        medicationId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateMedicationHandler(
  req: NextRequest,
  medicationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATIONS.UPDATE
      );

    const body =
      (await req.json()) as UpdateMedicationDto;

    const result =
      await updateMedicationService(
        auth.organizationId,
        medicationId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'MEDICATION_CATALOG_ITEM_UPDATED', entityType: 'medications', entityId: result.id, newValues: { active: result.active } });

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}
