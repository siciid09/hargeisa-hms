import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './patient-transfer.service';
import { patientTransferTransitionPermission } from './patient-transfer-action-permission';

const PATIENT_TRANSFER_PERMISSIONS = {
  READ:
    'patient_transfers.read',

  CREATE:
    'patient_transfers.create',

  UPDATE:
    'patient_transfers.update',
  ACCEPT: 'patient_transfers.accept',
  COMPLETE: 'patient_transfers.complete',
  CANCEL: 'patient_transfers.cancel',

  DELETE:
    'patient_transfers.delete',
} as const;

type RequiredPermission =
  Parameters<
    typeof requirePermission
  >[1];

function permission(
  value: string
): RequiredPermission {
  return value as RequiredPermission;
}

export async function createPatientTransferHandler(
  req: NextRequest,
  encounterId: string
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          PATIENT_TRANSFER_PERMISSIONS.CREATE
        )
      );

    const result =
      await service.createPatientTransferService(
        auth.organizationId,
        auth.userId,
        encounterId,
        body
      );

    return successResponse(
      result,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchPatientTransfersHandler(
  req: NextRequest,
  routeEncounterId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          PATIENT_TRANSFER_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchPatientTransfersService(
        auth.organizationId,
        searchParams,
        routeEncounterId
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

export async function getPatientTransferHandler(
  req: NextRequest,
  {
    transferId,
  }: {
    transferId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          PATIENT_TRANSFER_PERMISSIONS.READ
        )
      );

    const result =
      await service.getPatientTransferService(
        auth.organizationId,
        transferId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updatePatientTransferHandler(
  req: NextRequest,
  {
    transferId,
  }: {
    transferId: string;
  }
) {
  try {
    const body = await req.json();
    const status = typeof body?.status === 'string' ? body.status : '';
    const actionPermission = patientTransferTransitionPermission(status);
    const auth =
      await requirePermission(
        req,
        permission(
          actionPermission
        )
      );

    const result =
      await service.updatePatientTransferService(
        auth.organizationId,
        auth.userId,
        transferId,
        body
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deletePatientTransferHandler(
  req: NextRequest,
  {
    transferId,
  }: {
    transferId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          PATIENT_TRANSFER_PERMISSIONS.DELETE
        )
      );

    const result =
      await service.deletePatientTransferService(
        auth.organizationId,
        transferId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
