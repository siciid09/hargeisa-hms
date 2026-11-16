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
import { recordAuditEvent } from '@/modules/audit/audit.writer';

import * as service
  from './encounter.service';

export async function createEncounterHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const facilityId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.facilityId === 'string'
        ? body.facilityId
        : null;

    const departmentId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.departmentId === 'string'
        ? body.departmentId
        : null;

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTERS.CREATE,
        {
          facilityId,
          departmentId,
        }
      );

    const encounter =
      await service.createEncounterService(
        auth.organizationId,
        body,
        auth.userId
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_CREATED', entityType: 'encounters', entityId: encounter.id, patientId: encounter.patientId, encounterId: encounter.id, newValues: { status: encounter.status, encounterType: encounter.encounterType } });

    return successResponse(
      encounter,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchEncountersHandler(
  req: NextRequest
) {
  try {
    const facilityId =
      req.nextUrl.searchParams.get(
        'facilityId'
      );

    const departmentId =
      req.nextUrl.searchParams.get(
        'departmentId'
      );

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTERS.READ,
        {
          facilityId,
          departmentId,
        }
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchEncountersService(
        auth.organizationId,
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

export async function getEncounterHandler(
  req: NextRequest,
  {
    encounterId,
  }: {
    encounterId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTERS.READ
      );

    const scope =
      await service.getEncounterScopeService(
        auth.organizationId,
        encounterId
      );

    if (!scope) {
      throw new Error(
        `Encounter '${encounterId}' was not found in this organization.`
      );
    }

    await requirePermission(
      req,
      PERMISSIONS.ENCOUNTERS.READ,
      {
        facilityId:
          scope.facility_id,
        departmentId:
          scope.department_id,
      }
    );

    const encounter =
      await service.getEncounterService(
        auth.organizationId,
        encounterId
      );

    return successResponse(
      encounter
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateEncounterHandler(
  req: NextRequest,
  {
    encounterId,
  }: {
    encounterId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTERS.UPDATE
      );

    const scope =
      await service.getEncounterScopeService(
        auth.organizationId,
        encounterId
      );

    if (!scope) {
      throw new Error(
        `Encounter '${encounterId}' was not found in this organization.`
      );
    }

    await requirePermission(
      req,
      PERMISSIONS.ENCOUNTERS.UPDATE,
      {
        facilityId:
          scope.facility_id,
        departmentId:
          scope.department_id,
      }
    );

    const body =
      await req.json();

    const encounter =
      await service.updateEncounterService(
        auth.organizationId,
        encounterId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_UPDATED', entityType: 'encounters', entityId: encounter.id, patientId: encounter.patientId, encounterId: encounter.id, newValues: { status: encounter.status } });

    return successResponse(
      encounter
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
