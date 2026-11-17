import { NextRequest } from 'next/server';

import { ValidationError } from '@/lib/errors';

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
  from './queue-entry.service';
import { recordAuditEvent } from '@/modules/audit/audit.writer';

const QUEUE_LIFECYCLE_FIELDS = ['status', 'calledAt', 'serviceStartedAt', 'completedAt'] as const;

/**
 * Queue status and its timestamps change only through the audited queue actions
 * (POST /api/v1/queues/{id}/actions/{join|call-next},
 *  POST /api/v1/queue-entries/{id}/actions/{call|start|complete|no_show|cancel}).
 */
function rejectQueueLifecycleFields(body: unknown, allowWaitingStatus: boolean) {
  if (!body || typeof body !== 'object') return;
  for (const field of QUEUE_LIFECYCLE_FIELDS) {
    if (!(field in body)) continue;
    if (allowWaitingStatus && field === 'status' && (body as { status?: unknown }).status === 'waiting') continue;
    throw new ValidationError('Queue status changes use the queue actions (join, call-next, call, start, complete, no_show, cancel).');
  }
}

export async function createQueueEntryHandler(
  req: NextRequest,
  {
    queueId,
  }: {
    queueId: string;
  }
) {
  try {
    const body =
      await req.json();
    rejectQueueLifecycleFields(body, true);

    const bodyQueueId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.queueId === 'string'
        ? body.queueId
        : queueId;

    const queueScope =
      typeof body === 'object' &&
      body !== null
        ? body
        : {};

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUE_ENTRIES.CREATE,
        {
          facilityId:
            typeof queueScope.facilityId === 'string'
              ? queueScope.facilityId
              : undefined,
          departmentId:
            typeof queueScope.departmentId === 'string'
              ? queueScope.departmentId
              : undefined,
        }
      );

    if (
      bodyQueueId !== queueId
    ) {
      throw new ValidationError(
        'Queue ID in the request body does not match the route queue ID.'
      );
    }

    const queueEntry =
      await service.createQueueEntryService(
        auth.organizationId,
        {
          ...body,
          queueId,
        }
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'QUEUE_ENTRY_CREATED', entityType: 'queue_entries', entityId: queueEntry.id, patientId: queueEntry.patientId, encounterId: queueEntry.encounterId ?? undefined, newValues: { queueId: queueEntry.queueId, status: queueEntry.status, ticketNumber: queueEntry.ticketNumber } });

    return successResponse(
      queueEntry,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchQueueEntriesHandler(
  req: NextRequest,
  {
    queueId,
  }: {
    queueId: string;
  }
) {
  try {
    const requestedQueueId =
      req.nextUrl.searchParams.get(
        'queueId'
      );

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUE_ENTRIES.READ
      );

    if (
      requestedQueueId &&
      requestedQueueId !== queueId
    ) {
      throw new ValidationError(
        'Queue ID in the query does not match the route queue ID.'
      );
    }

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchQueueEntriesService(
        auth.organizationId,
        {
          ...searchParams,
          queueId,
        }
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

export async function getQueueEntryHandler(
  req: NextRequest,
  {
    queueEntryId,
  }: {
    queueEntryId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUE_ENTRIES.READ
      );

    const scope =
      await repositoryScopeForAuthorization(
        queueEntryId,
        auth.organizationId
      );

    await requirePermission(
      req,
      PERMISSIONS.QUEUE_ENTRIES.READ,
      {
        facilityId:
          scope?.facility_id ?? null,
        departmentId:
          scope?.department_id ?? null,
      }
    );

    const queueEntry =
      await service.getQueueEntryService(
        auth.organizationId,
        queueEntryId
      );

    return successResponse(
      queueEntry
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateQueueEntryHandler(
  req: NextRequest,
  {
    queueEntryId,
  }: {
    queueEntryId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUE_ENTRIES.UPDATE
      );

    const scope =
      await repositoryScopeForAuthorization(
        queueEntryId,
        auth.organizationId
      );

    await requirePermission(
      req,
      PERMISSIONS.QUEUE_ENTRIES.UPDATE,
      {
        facilityId:
          scope?.facility_id ?? null,
        departmentId:
          scope?.department_id ?? null,
      }
    );

    const body =
      await req.json();
    rejectQueueLifecycleFields(body, false);

    const queueEntry =
      await service.updateQueueEntryService(
        auth.organizationId,
        queueEntryId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'QUEUE_ENTRY_UPDATED', entityType: 'queue_entries', entityId: queueEntry.id, patientId: queueEntry.patientId, encounterId: queueEntry.encounterId ?? undefined, newValues: { status: queueEntry.status, changedFields: Object.keys(body ?? {}) } });

    return successResponse(
      queueEntry
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

async function repositoryScopeForAuthorization(
  queueEntryId: string,
  organizationId: string
) {
  const { findQueueEntryScope } =
    await import(
      './queue-entry.repository'
    );

  return findQueueEntryScope(
    queueEntryId,
    organizationId
  );
}
