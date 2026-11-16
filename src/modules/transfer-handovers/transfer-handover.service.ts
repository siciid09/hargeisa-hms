import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createTransferHandoverSchema,
  updateTransferHandoverSchema,
  transferHandoverSearchSchema,
} from './transfer-handover.validation';

import {
  mapTransferHandoverRowToDomain,
} from './transfer-handover.mapper';

import * as repository
  from './transfer-handover.repository';
import { resolveActorStaffId } from '@/modules/audit/audit.writer';

import type {
  CreateTransferHandoverDTO,
  TransferHandover,
  TransferHandoverListResult,
  UpdateTransferHandoverDTO,
} from './transfer-handover.types';

export async function createTransferHandoverService(
  organizationId: string,
  authUserId: string,
  routeTransferId: string,
  payload: unknown
): Promise<TransferHandover> {
  const validation =
    createTransferHandoverSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid transfer handover data.',
      validation.error.issues
    );
  }

  const submitted = validation.data;

  const transfer =
    await repository.findTransferScope(
      routeTransferId,
      organizationId
    );

  if (!transfer) {
    throw new NotFoundError(
      `Patient transfer '${routeTransferId}' was not found in this organization.`
    );
  }

  const actorStaffId = await resolveActorStaffId(organizationId, authUserId);
  if (!actorStaffId) throw new NotFoundError('The signed-in staff account could not be resolved in this organization.');
  const data: CreateTransferHandoverDTO = {
    transferId: routeTransferId,
    handedOverByStaffId: actorStaffId,
    receivedByStaffId: null,
    handoverAt: new Date().toISOString(),
    situation: submitted.situation ?? null,
    background: submitted.background ?? null,
    assessment: submitted.assessment ?? null,
    recommendation: submitted.recommendation ?? null,
    pendingTasks: submitted.pendingTasks ?? null,
    medicationsSummary: submitted.medicationsSummary ?? null,
    equipmentSummary: submitted.equipmentSummary ?? null,
    note: submitted.note ?? null,
  };

  const row =
      await repository.createTransferHandover(
      organizationId,
      authUserId,
      data
    );

  return mapTransferHandoverRowToDomain(
    row
  );
}

export async function getTransferHandoverService(
  organizationId: string,
  handoverId: string
): Promise<TransferHandover> {
  const row =
    await repository.findTransferHandoverById(
      organizationId,
      handoverId
    );

  if (!row) {
    throw new NotFoundError(
      `Transfer handover '${handoverId}' was not found in this organization.`
    );
  }

  return mapTransferHandoverRowToDomain(
    row
  );
}

export async function searchTransferHandoversService(
  organizationId: string,
  queryParams: unknown,
  routeTransferId?: string
): Promise<TransferHandoverListResult> {
  const validation =
    transferHandoverSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid transfer handover search parameters.',
      validation.error.issues
    );
  }

  const {
    transferId,
    handedOverByStaffId,
    receivedByStaffId,
    handoverFrom,
    handoverTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routeTransferId &&
    transferId &&
    routeTransferId !==
      transferId
  ) {
    throw new ValidationError(
      'Transfer ID in the query does not match the route transfer ID.'
    );
  }

  const targetTransferId =
    routeTransferId ??
    transferId;

  if (
    targetTransferId
  ) {
    const transfer =
      await repository.findTransferScope(
        targetTransferId,
        organizationId
      );

    if (!transfer) {
      throw new NotFoundError(
        `Patient transfer '${targetTransferId}' was not found in this organization.`
      );
    }
  }

  if (
    handedOverByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        handedOverByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Handed-over-by staff '${handedOverByStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    receivedByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        receivedByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Received-by staff '${receivedByStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchTransferHandovers(
      organizationId,
      {
        transferId:
          targetTransferId,
        handedOverByStaffId,
        receivedByStaffId,
        handoverFrom,
        handoverTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapTransferHandoverRowToDomain
      ),

    meta: {
      total:
        result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total /
                limit
            ),
    },
  };
}

export async function updateTransferHandoverService(
  organizationId: string,
  handoverId: string,
  payload: unknown
): Promise<TransferHandover> {
  const validation =
    updateTransferHandoverSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid transfer handover update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findTransferHandoverById(
      organizationId,
      handoverId
    );

  if (!existing) {
    throw new NotFoundError(
      `Transfer handover '${handoverId}' was not found in this organization.`
    );
  }

  const data:
    UpdateTransferHandoverDTO =
      validation.data;

  const transferId =
    data.transferId ??
    existing.transfer_id;

  const transfer =
    await repository.findTransferScope(
      transferId,
      organizationId
    );

  if (!transfer) {
    throw new NotFoundError(
      `Patient transfer '${transferId}' was not found in this organization.`
    );
  }

  if (
    data.handedOverByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        data.handedOverByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Handed-over-by staff '${data.handedOverByStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    data.receivedByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        data.receivedByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Received-by staff '${data.receivedByStaffId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateTransferHandover(
      organizationId,
      handoverId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Transfer handover '${handoverId}' was not found in this organization.`
    );
  }

  return mapTransferHandoverRowToDomain(
    row
  );
}

export async function deleteTransferHandoverService(
  organizationId: string,
  handoverId: string
): Promise<TransferHandover> {
  const existing =
    await repository.findTransferHandoverById(
      organizationId,
      handoverId
    );

  if (!existing) {
    throw new NotFoundError(
      `Transfer handover '${handoverId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteTransferHandover(
      organizationId,
      handoverId
    );

  if (!row) {
    throw new NotFoundError(
      `Transfer handover '${handoverId}' was not found in this organization.`
    );
  }

  return mapTransferHandoverRowToDomain(
    row
  );
}
