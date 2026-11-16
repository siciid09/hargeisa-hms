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

import * as service
  from './encounter-location.service';

import * as repository
  from './encounter-location.repository';
import { recordAuditEvent } from '@/modules/audit/audit.writer';
import * as encounterService from '@/modules/encounters/encounter.service';

export async function createEncounterLocationHandler(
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
        PERMISSIONS.ENCOUNTER_LOCATIONS.CREATE
      );

    const body =
      await req.json();

    const location =
      await service.createEncounterLocationService(
        auth.organizationId,
        encounterId,
        body
      );
    const encounter = await encounterService.getEncounterService(auth.organizationId, encounterId);
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_LOCATION_CREATED', entityType: 'encounter_locations', entityId: location.id, patientId: encounter.patientId, encounterId });

    return successResponse(
      location,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchEncounterLocationsHandler(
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
        PERMISSIONS.ENCOUNTER_LOCATIONS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchEncounterLocationsService(
        auth.organizationId,
        searchParams,
        encounterId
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

export async function getEncounterLocationHandler(
  req: NextRequest,
  {
    encounterLocationId,
  }: {
    encounterLocationId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTER_LOCATIONS.READ
      );

    const scope =
      await repository.findEncounterLocationScope(
        encounterLocationId,
        auth.organizationId
      );

    if (!scope) {
      throw new Error(
        `Encounter location '${encounterLocationId}' was not found in this organization.`
      );
    }

    await requirePermission(
      req,
      PERMISSIONS.ENCOUNTER_LOCATIONS.READ,
      {
        facilityId:
          scope.facility_id,
        departmentId:
          scope.department_id,
      }
    );

    const location =
      await service.getEncounterLocationService(
        auth.organizationId,
        encounterLocationId
      );

    return successResponse(
      location
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateEncounterLocationHandler(
  req: NextRequest,
  {
    encounterLocationId,
  }: {
    encounterLocationId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTER_LOCATIONS.UPDATE
      );

    const scope =
      await repository.findEncounterLocationScope(
        encounterLocationId,
        auth.organizationId
      );

    if (!scope) {
      throw new Error(
        `Encounter location '${encounterLocationId}' was not found in this organization.`
      );
    }

    await requirePermission(
      req,
      PERMISSIONS.ENCOUNTER_LOCATIONS.UPDATE,
      {
        facilityId:
          scope.facility_id,
        departmentId:
          scope.department_id,
      }
    );

    const body =
      await req.json();

    const location =
      await service.updateEncounterLocationService(
        auth.organizationId,
        encounterLocationId,
        body
      );
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_LOCATION_UPDATED', entityType: 'encounter_locations', entityId: location.id, patientId: scope.patient_id, encounterId: scope.encounter_id });

    return successResponse(
      location
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteEncounterLocationHandler(req: NextRequest, { encounterLocationId }: { encounterLocationId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ENCOUNTER_LOCATIONS.DELETE);
    const scope = await repository.findEncounterLocationScope(encounterLocationId, auth.organizationId);
    if (!scope) throw new Error('Encounter location was not found in this organization.');
    await requirePermission(req, PERMISSIONS.ENCOUNTER_LOCATIONS.DELETE, { facilityId: scope.facility_id, departmentId: scope.department_id });
    const location = await service.deleteEncounterLocationService(auth.organizationId, encounterLocationId);
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_LOCATION_DELETED', entityType: 'encounter_locations', entityId: location.id, patientId: scope.patient_id, encounterId: scope.encounter_id });
    return successResponse({ deleted: true, id: location.id });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
