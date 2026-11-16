import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createProviderScheduleSchema,
  providerScheduleSearchSchema,
  updateProviderScheduleSchema,
} from './provider-schedule.validation';

import {
  mapProviderScheduleRowToDomain,
} from './provider-schedule.mapper';

import * as repository
  from './provider-schedule.repository';

import type {
  ProviderSchedule,
  ProviderScheduleListResult,
  CreateProviderScheduleDTO,
  UpdateProviderScheduleDTO,
} from './provider-schedule.types';

export async function createProviderScheduleService(
  organizationId: string,
  payload: unknown
): Promise<ProviderSchedule> {
  const validation =
    createProviderScheduleSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid provider schedule data.',
      validation.error.issues
    );
  }

  const data: CreateProviderScheduleDTO =
    validation.data;

  const staffExists =
    await repository.staffBelongsToOrganization(
      data.staffId,
      organizationId
    );

  if (!staffExists) {
    throw new NotFoundError(
      `Staff '${data.staffId}' was not found in this organization.`
    );
  }

  if (
    data.departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToStaffOrganization(
        data.departmentId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${data.departmentId}' was not found in this organization.`
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToStaffOrganization(
        data.locationId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${data.locationId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createProviderSchedule(
      data,
      organizationId
    );

  return mapProviderScheduleRowToDomain(
    row
  );
}

export async function getProviderScheduleService(
  organizationId: string,
  scheduleId: string
): Promise<ProviderSchedule> {
  if (!scheduleId) {
    throw new ValidationError(
      'Schedule ID is required.'
    );
  }

  const row =
    await repository.findProviderScheduleById(
      scheduleId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Provider schedule '${scheduleId}' was not found in this organization.`
    );
  }

  return mapProviderScheduleRowToDomain(
    row
  );
}

export async function searchProviderSchedulesService(
  organizationId: string,
  queryParams: unknown
): Promise<ProviderScheduleListResult> {
  const validation =
    providerScheduleSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid provider schedule search parameters.',
      validation.error.issues
    );
  }

  const {
    staffId,
    departmentId,
    locationId,
    weekday,
    active,
    effectiveFrom,
    effectiveTo,
    page,
    limit,
  } = validation.data;

  if (
    staffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        staffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${staffId}' was not found in this organization.`
      );
    }
  }

  if (
    departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToStaffOrganization(
        departmentId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${departmentId}' was not found in this organization.`
      );
    }
  }

  if (
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToStaffOrganization(
        locationId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${locationId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchProviderSchedules(
      organizationId,
      staffId,
      departmentId,
      locationId,
      weekday,
      active,
      effectiveFrom,
      effectiveTo,
      limit,
      offset
    );

  return {
    data:
      result.rows.map(
        mapProviderScheduleRowToDomain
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

export async function updateProviderScheduleService(
  organizationId: string,
  scheduleId: string,
  payload: unknown
): Promise<ProviderSchedule> {
  if (!scheduleId) {
    throw new ValidationError(
      'Schedule ID is required.'
    );
  }

  const validation =
    updateProviderScheduleSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid provider schedule update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findProviderScheduleById(
      scheduleId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Provider schedule '${scheduleId}' was not found in this organization.`
    );
  }

  const data: UpdateProviderScheduleDTO =
    validation.data;

  if (
    data.departmentId
  ) {
    const departmentExists =
      await repository.departmentBelongsToStaffOrganization(
        data.departmentId,
        organizationId
      );

    if (!departmentExists) {
      throw new NotFoundError(
        `Department '${data.departmentId}' was not found in this organization.`
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToStaffOrganization(
        data.locationId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${data.locationId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateProviderSchedule(
      scheduleId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Provider schedule '${scheduleId}' was not found in this organization.`
    );
  }

  return mapProviderScheduleRowToDomain(
    row
  );
}