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
  createMedicationDispenseService,
  deleteMedicationDispenseService,
  getMedicationDispenseService,
  searchMedicationDispensesService,
  updateMedicationDispenseService,
} from './medication-dispense.service';

import type {
  CreateMedicationDispenseDto,
  UpdateMedicationDispenseDto,
} from './medication-dispense.types';

export async function createMedicationDispenseHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_DISPENSES.CREATE
      );

    const body =
      (await req.json()) as CreateMedicationDispenseDto;
    const result =
      await createMedicationDispenseService(
        auth.organizationId,
        auth.userId,
        { ...body, dispensedByStaffId: undefined }
      );

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchMedicationDispensesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_DISPENSES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      medicationRequestId:
        url.searchParams.get(
          'medicationRequestId'
        ) ?? undefined,

      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      medicationId:
        url.searchParams.get(
          'medicationId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      dispensedByStaffId:
        url.searchParams.get(
          'dispensedByStaffId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      lotNumber:
        url.searchParams.get(
          'lotNumber'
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
      await searchMedicationDispensesService(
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

export async function getMedicationDispenseHandler(
  req: NextRequest,
  medicationDispenseId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_DISPENSES.READ
      );

    const result =
      await getMedicationDispenseService(
        auth.organizationId,
        medicationDispenseId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateMedicationDispenseHandler(
  req: NextRequest,
  medicationDispenseId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_DISPENSES.UPDATE
      );

    const body =
      (await req.json()) as UpdateMedicationDispenseDto;

    const result =
      await updateMedicationDispenseService(
        auth.organizationId,
        medicationDispenseId,
        { ...body, dispensedByStaffId: undefined }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'MEDICATION_DISPENSE_UPDATED', entityType: 'medication_dispenses', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, newValues: { status: result.status, medicationId: result.medicationId } });

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteMedicationDispenseHandler(
  req: NextRequest,
  medicationDispenseId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_DISPENSES.DELETE
      );

    const existing = await getMedicationDispenseService(auth.organizationId, medicationDispenseId);
    const result =
      await deleteMedicationDispenseService(
        auth.organizationId,
        medicationDispenseId
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'MEDICATION_DISPENSE_DELETED', entityType: 'medication_dispenses', entityId: existing.id, patientId: existing.patientId, encounterId: existing.encounterId ?? undefined, oldValues: { status: existing.status, medicationId: existing.medicationId } });

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}
