import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAssetMaintenanceSchema,
  searchAssetMaintenanceSchema,
  updateAssetMaintenanceSchema,
} from './asset-maintenance.validation';

import {
  assetBelongsToOrganization,
  createAssetMaintenance,
  findAssetMaintenanceById,
  searchAssetMaintenance,
  staffBelongsToOrganization,
  updateAssetMaintenance,
} from './asset-maintenance.repository';

import {
  mapAssetMaintenanceRowToDomain,
} from './asset-maintenance.mapper';

export async function createAssetMaintenanceService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createAssetMaintenanceSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid asset maintenance data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const assetValid =
    await assetBelongsToOrganization(
      data.assetId,
      organizationId
    );

  if (!assetValid) {
    throw new NotFoundError(
      'Asset was not found in this organization.'
    );
  }

  if (
    data.performedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.performedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Performing staff member was not found in this organization.'
      );
    }
  }

  const row =
    await createAssetMaintenance(
      organizationId,
      data
    );

  return mapAssetMaintenanceRowToDomain(
    row
  );
}

export async function getAssetMaintenanceService(
  organizationId: string,
  maintenanceId: string
) {
  const row =
    await findAssetMaintenanceById(
      organizationId,
      maintenanceId
    );

  if (!row) {
    throw new NotFoundError(
      `Asset maintenance '${maintenanceId}' was not found.`
    );
  }

  return mapAssetMaintenanceRowToDomain(
    row
  );
}

export async function searchAssetMaintenanceService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchAssetMaintenanceSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid asset maintenance search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchAssetMaintenance(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapAssetMaintenanceRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

export async function updateAssetMaintenanceService(
  organizationId: string,
  maintenanceId: string,
  input: unknown
) {
  const parsed =
    updateAssetMaintenanceSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid asset maintenance update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findAssetMaintenanceById(
      organizationId,
      maintenanceId
    );

  if (!existing) {
    throw new NotFoundError(
      `Asset maintenance '${maintenanceId}' was not found.`
    );
  }

  const data = parsed.data;

  const assetId =
    data.assetId ??
    existing.asset_id;

  const performedByStaffId =
    data.performedByStaffId !==
    undefined
      ? data.performedByStaffId
      : existing.performed_by_staff_id;

  const scheduledAt =
    data.scheduledAt !==
    undefined
      ? data.scheduledAt
      : existing.scheduled_at;

  const startedAt =
    data.startedAt !==
    undefined
      ? data.startedAt
      : existing.started_at;

  const completedAt =
    data.completedAt !==
    undefined
      ? data.completedAt
      : existing.completed_at;

  const nextDueAt =
    data.nextDueAt !==
    undefined
      ? data.nextDueAt
      : existing.next_due_at;

  const finalStatus =
    data.status ??
    existing.status;

  const assetValid =
    await assetBelongsToOrganization(
      assetId,
      organizationId
    );

  if (!assetValid) {
    throw new NotFoundError(
      'Asset was not found in this organization.'
    );
  }

  if (
    performedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        performedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Performing staff member was not found in this organization.'
      );
    }
  }

  const scheduledMs =
    scheduledAt
      ? new Date(
          scheduledAt instanceof Date
            ? scheduledAt
            : scheduledAt
        ).getTime()
      : null;

  const startedMs =
    startedAt
      ? new Date(
          startedAt instanceof Date
            ? startedAt
            : startedAt
        ).getTime()
      : null;

  const completedMs =
    completedAt
      ? new Date(
          completedAt instanceof Date
            ? completedAt
            : completedAt
        ).getTime()
      : null;

  const nextDueMs =
    nextDueAt
      ? new Date(
          nextDueAt instanceof Date
            ? nextDueAt
            : nextDueAt
        ).getTime()
      : null;

  if (
    scheduledMs !== null &&
    startedMs !== null &&
    startedMs < scheduledMs
  ) {
    throw new ValidationError(
      'startedAt must not be earlier than scheduledAt.'
    );
  }

  if (
    startedMs !== null &&
    completedMs !== null &&
    completedMs < startedMs
  ) {
    throw new ValidationError(
      'completedAt must not be earlier than startedAt.'
    );
  }

  if (
    completedMs !== null &&
    nextDueMs !== null &&
    nextDueMs <= completedMs
  ) {
    throw new ValidationError(
      'nextDueAt must be later than completedAt.'
    );
  }

  if (
    finalStatus ===
      'completed' &&
    completedMs === null
  ) {
    throw new ValidationError(
      'completedAt is required when status is completed.'
    );
  }

  if (
    finalStatus ===
      'in_progress' &&
    startedMs === null
  ) {
    throw new ValidationError(
      'startedAt is required when status is in_progress.'
    );
  }

  const row =
    await updateAssetMaintenance(
      organizationId,
      maintenanceId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Asset maintenance '${maintenanceId}' was not found.`
    );
  }

  return mapAssetMaintenanceRowToDomain(
    row
  );
}