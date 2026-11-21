import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createQueueSchema,
  updateQueueSchema,
  queueSearchSchema,
} from './queue.validation';

import {
  mapQueueRowToDomain,
} from './queue.mapper';

import * as repository
  from './queue.repository';

import type {
  Queue,
  QueueListResult,
  CreateQueueDTO,
  UpdateQueueDTO,
} from './queue.types';

export async function createQueueService(
  organizationId: string,
  payload: unknown
): Promise<Queue> {
  const validation =
    createQueueSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid queue data.',
      validation.error.issues
    );
  }

  const data: CreateQueueDTO =
    validation.data;

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${data.facilityId}' was not found in this organization.`
    );
  }

  if (
    data.departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        data.departmentId,
        data.facilityId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${data.departmentId}' was not found in this facility.`
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        data.locationId,
        data.facilityId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${data.locationId}' was not found in this facility.`
      );
    }
  }

  const row =
    await repository.createQueue(
      data
    );

  return mapQueueRowToDomain(
    row
  );
}

export async function getQueueService(
  organizationId: string,
  queueId: string
): Promise<Queue> {
  if (!queueId) {
    throw new ValidationError(
      'Queue ID is required.'
    );
  }

  const row =
    await repository.findQueueById(
      queueId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Queue '${queueId}' was not found in this organization.`
    );
  }

  return mapQueueRowToDomain(
    row
  );
}

export async function searchQueuesService(
  organizationId: string,
  queryParams: unknown
): Promise<QueueListResult> {
  const validation =
    queueSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid queue search parameters.',
      validation.error.issues
    );
  }

  const {
    facilityId,
    departmentId,
    locationId,
    active,
    servicePoint,
    q,
    page,
    limit,
  } = validation.data;

  if (
    facilityId
  ) {
    const facilityExists =
      await repository.facilityBelongsToOrganization(
        facilityId,
        organizationId
      );

    if (!facilityExists) {
      throw new NotFoundError(
        `Facility '${facilityId}' was not found in this organization.`
      );
    }
  }

  if (
    departmentId &&
    facilityId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        departmentId,
        facilityId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${departmentId}' was not found in this facility.`
      );
    }
  }

  if (
    locationId &&
    facilityId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        locationId,
        facilityId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${locationId}' was not found in this facility.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchQueues(
      organizationId,
      {
        facilityId,
        departmentId,
        locationId,
        active,
        servicePoint,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapQueueRowToDomain
      ),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total / limit
            ),
    },
  };
}

export async function updateQueueService(
  organizationId: string,
  queueId: string,
  payload: unknown
): Promise<Queue> {
  if (!queueId) {
    throw new ValidationError(
      'Queue ID is required.'
    );
  }

  const validation =
    updateQueueSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid queue update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findQueueById(
      queueId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Queue '${queueId}' was not found in this organization.`
    );
  }

  const data: UpdateQueueDTO =
    validation.data;

  const targetFacilityId =
    data.facilityId ??
    existing.facility_id;

  const targetDepartmentId =
    data.departmentId !== undefined
      ? data.departmentId
      : existing.department_id;

  const targetLocationId =
    data.locationId !== undefined
      ? data.locationId
      : existing.location_id;

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      targetFacilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${targetFacilityId}' was not found in this organization.`
    );
  }

  if (
    targetDepartmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToFacility(
        targetDepartmentId,
        targetFacilityId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${targetDepartmentId}' was not found in this facility.`
      );
    }
  }

  if (
    targetLocationId
  ) {
    const locationExists =
      await repository.locationBelongsToFacility(
        targetLocationId,
        targetFacilityId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${targetLocationId}' was not found in this facility.`
      );
    }
  }

  const row =
    await repository.updateQueue(
      queueId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Queue '${queueId}' was not found in this organization.`
    );
  }

  return mapQueueRowToDomain(
    row
  );
}