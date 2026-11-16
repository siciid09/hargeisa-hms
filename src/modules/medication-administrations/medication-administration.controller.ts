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
import { ConflictError } from '@/lib/errors';
import { recordNursingMedicationAdministration } from '@/modules/nursing/nursing-records.service';
import { mapMedicationAdministrationRowToDomain } from './medication-administration.mapper';
import type { MedicationAdministrationRow } from './medication-administration.types';

import {
  getMedicationAdministrationService,
  searchMedicationAdministrationsService,
} from './medication-administration.service';

import type {
  CreateMedicationAdministrationDto,
  UpdateMedicationAdministrationDto,
} from './medication-administration.types';

export async function createMedicationAdministrationHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_ADMINISTRATIONS.CREATE
      );

    const body =
      (await req.json()) as CreateMedicationAdministrationDto;
    const row = await recordNursingMedicationAdministration(
      auth.organizationId,
      auth.userId,
      body,
      { requestId: req.headers.get('x-request-id') ?? undefined }
    );
    const result = mapMedicationAdministrationRowToDomain(row as MedicationAdministrationRow);

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchMedicationAdministrationsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_ADMINISTRATIONS.READ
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

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      medicationId:
        url.searchParams.get(
          'medicationId'
        ) ?? undefined,

      administeredByStaffId:
        url.searchParams.get(
          'administeredByStaffId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      route:
        url.searchParams.get(
          'route'
        ) ?? undefined,

      site:
        url.searchParams.get(
          'site'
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
      await searchMedicationAdministrationsService(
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

export async function getMedicationAdministrationHandler(
  req: NextRequest,
  medicationAdministrationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_ADMINISTRATIONS.READ
      );

    const result =
      await getMedicationAdministrationService(
        auth.organizationId,
        medicationAdministrationId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateMedicationAdministrationHandler(
  req: NextRequest,
  medicationAdministrationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.MEDICATION_ADMINISTRATIONS.UPDATE
      );

    throw new ConflictError('Medication administration records cannot be overwritten. Use the reasoned correction workflow.');
  } catch (error) {
    return errorResponse(error);
  }
}
