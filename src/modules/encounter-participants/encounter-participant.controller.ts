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
  from './encounter-participant.service';

import * as repository
  from './encounter-participant.repository';
import { recordAuditEvent } from '@/modules/audit/audit.writer';
import * as encounterService from '@/modules/encounters/encounter.service';

export async function createEncounterParticipantHandler(
  req: NextRequest,
  {
    encounterId,
  }: {
    encounterId: string;
  }
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTER_PARTICIPANTS.CREATE
      );

    const participant =
      await service.createEncounterParticipantService(
        auth.organizationId,
        encounterId,
        body
      );
    const encounter = await encounterService.getEncounterService(auth.organizationId, encounterId);
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_PARTICIPANT_CREATED', entityType: 'encounter_participants', entityId: participant.id, patientId: encounter.patientId, encounterId });

    return successResponse(
      participant,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchEncounterParticipantsHandler(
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
        PERMISSIONS.ENCOUNTER_PARTICIPANTS.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchEncounterParticipantsService(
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

export async function getEncounterParticipantHandler(
  req: NextRequest,
  {
    participantId,
  }: {
    participantId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTER_PARTICIPANTS.READ
      );

    const scope =
      await repository.findEncounterParticipantScope(
        participantId,
        auth.organizationId
      );

    if (!scope) {
      throw new Error(
        `Encounter participant '${participantId}' was not found in this organization.`
      );
    }

    await requirePermission(
      req,
      PERMISSIONS.ENCOUNTER_PARTICIPANTS.READ,
      {
        facilityId:
          scope.facility_id,
        departmentId:
          scope.department_id,
      }
    );

    const participant =
      await service.getEncounterParticipantService(
        auth.organizationId,
        participantId
      );

    return successResponse(
      participant
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateEncounterParticipantHandler(
  req: NextRequest,
  {
    participantId,
  }: {
    participantId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ENCOUNTER_PARTICIPANTS.UPDATE
      );

    const scope =
      await repository.findEncounterParticipantScope(
        participantId,
        auth.organizationId
      );

    if (!scope) {
      throw new Error(
        `Encounter participant '${participantId}' was not found in this organization.`
      );
    }

    await requirePermission(
      req,
      PERMISSIONS.ENCOUNTER_PARTICIPANTS.UPDATE,
      {
        facilityId:
          scope.facility_id,
        departmentId:
          scope.department_id,
      }
    );

    const body =
      await req.json();

    const participant =
      await service.updateEncounterParticipantService(
        auth.organizationId,
        participantId,
        body
      );
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_PARTICIPANT_UPDATED', entityType: 'encounter_participants', entityId: participant.id, patientId: scope.patient_id, encounterId: scope.encounter_id });

    return successResponse(
      participant
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteEncounterParticipantHandler(req: NextRequest, { participantId }: { participantId: string }) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.ENCOUNTER_PARTICIPANTS.DELETE);
    const scope = await repository.findEncounterParticipantScope(participantId, auth.organizationId);
    if (!scope) throw new Error('Encounter participant was not found in this organization.');
    await requirePermission(req, PERMISSIONS.ENCOUNTER_PARTICIPANTS.DELETE, { facilityId: scope.facility_id, departmentId: scope.department_id });
    const participant = await service.deleteEncounterParticipantService(auth.organizationId, participantId);
    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'ENCOUNTER_PARTICIPANT_DELETED', entityType: 'encounter_participants', entityId: participant.id, patientId: scope.patient_id, encounterId: scope.encounter_id });
    return successResponse({ deleted: true, id: participant.id });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
