import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createCarePlanSchema,
  updateCarePlanSchema,
  carePlanSearchSchema,
} from './care-plan.validation';

import {
  mapCarePlanRowToDomain,
} from './care-plan.mapper';

import * as repository
  from './care-plan.repository';

import type {
  CarePlan,
  CarePlanListResult,
  CreateCarePlanDTO,
  UpdateCarePlanDTO,
} from './care-plan.types';

export async function createCarePlanService(
  organizationId: string,
  payload: unknown
): Promise<CarePlan> {
  const validation =
    createCarePlanSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid care plan data.',
      validation.error.issues
    );
  }

  const data: CreateCarePlanDTO =
    validation.data;

  const patientExists =
    await repository.patientBelongsToOrganization(
      data.patientId,
      organizationId
    );

  if (!patientExists) {
    throw new NotFoundError(
      `Patient '${data.patientId}' was not found in this organization.`
    );
  }

  if (data.encounterId) {
    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        data.encounterId,
        data.patientId,
        organizationId
      );

    if (!encounterMatchesPatient) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (data.authorStaffId) {
    const authorExists =
      await repository.staffBelongsToOrganization(
        data.authorStaffId,
        organizationId
      );

    if (!authorExists) {
      throw new NotFoundError(
        `Author staff '${data.authorStaffId}' was not found in this organization.`
      );
    }
  }

  const startsAt =
    data.startsAt ?? null;

  const endsAt =
    data.endsAt ?? null;

  if (
    startsAt &&
    endsAt &&
    startsAt > endsAt
  ) {
    throw new ValidationError(
      'startsAt must be earlier than or equal to endsAt.'
    );
  }

  const row =
    await repository.createCarePlan(
      data
    );

  return mapCarePlanRowToDomain(
    row
  );
}

export async function getCarePlanService(
  organizationId: string,
  carePlanId: string
): Promise<CarePlan> {
  if (!carePlanId) {
    throw new ValidationError(
      'Care plan ID is required.'
    );
  }

  const row =
    await repository.findCarePlanById(
      carePlanId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Care plan '${carePlanId}' was not found in this organization.`
    );
  }

  return mapCarePlanRowToDomain(
    row
  );
}

export async function searchCarePlansService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<CarePlanListResult> {
  const validation =
    carePlanSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid care plan search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    authorStaffId,
    status,
    intent,
    startsFrom,
    startsTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routePatientId &&
    patientId &&
    routePatientId !== patientId
  ) {
    throw new ValidationError(
      'Patient ID in the query does not match the route patient ID.'
    );
  }

  const targetPatientId =
    routePatientId ??
    patientId;

  if (targetPatientId) {
    const patientExists =
      await repository.patientBelongsToOrganization(
        targetPatientId,
        organizationId
      );

    if (!patientExists) {
      throw new NotFoundError(
        `Patient '${targetPatientId}' was not found in this organization.`
      );
    }
  }

  if (encounterId) {
    if (!targetPatientId) {
      throw new ValidationError(
        'patientId is required when filtering by encounterId.'
      );
    }

    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        encounterId,
        targetPatientId,
        organizationId
      );

    if (!encounterMatchesPatient) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (authorStaffId) {
    const authorExists =
      await repository.staffBelongsToOrganization(
        authorStaffId,
        organizationId
      );

    if (!authorExists) {
      throw new NotFoundError(
        `Author staff '${authorStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchCarePlans(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        authorStaffId,
        status,
        intent,
        startsFrom,
        startsTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapCarePlanRowToDomain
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
              result.total / limit
            ),
    },
  };
}

export async function updateCarePlanService(
  organizationId: string,
  carePlanId: string,
  payload: unknown
): Promise<CarePlan> {
  if (!carePlanId) {
    throw new ValidationError(
      'Care plan ID is required.'
    );
  }

  const validation =
    updateCarePlanSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid care plan update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findCarePlanById(
      carePlanId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Care plan '${carePlanId}' was not found in this organization.`
    );
  }

  const data: UpdateCarePlanDTO =
    validation.data;

  const targetEncounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  if (targetEncounterId) {
    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        targetEncounterId,
        existing.patient_id,
        organizationId
      );

    if (!encounterMatchesPatient) {
      throw new ValidationError(
        'The encounter does not belong to the care plan patient.'
      );
    }
  }

  const targetAuthorStaffId =
    data.authorStaffId !== undefined
      ? data.authorStaffId
      : existing.author_staff_id;

  if (targetAuthorStaffId) {
    const authorExists =
      await repository.staffBelongsToOrganization(
        targetAuthorStaffId,
        organizationId
      );

    if (!authorExists) {
      throw new NotFoundError(
        `Author staff '${targetAuthorStaffId}' was not found in this organization.`
      );
    }
  }

  const finalStartsAt =
    data.startsAt !== undefined
      ? data.startsAt
      : existing.starts_at instanceof Date
        ? existing.starts_at.toISOString()
        : existing.starts_at;

  const finalEndsAt =
    data.endsAt !== undefined
      ? data.endsAt
      : existing.ends_at instanceof Date
        ? existing.ends_at.toISOString()
        : existing.ends_at;

  if (
    finalStartsAt &&
    finalEndsAt &&
    finalStartsAt > finalEndsAt
  ) {
    throw new ValidationError(
      'startsAt must be earlier than or equal to endsAt.'
    );
  }

  const row =
    await repository.updateCarePlan(
      carePlanId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Care plan '${carePlanId}' was not found in this organization.`
    );
  }

  return mapCarePlanRowToDomain(
    row
  );
}

export async function deleteCarePlanService(
  organizationId: string,
  carePlanId: string
): Promise<CarePlan> {
  if (!carePlanId) {
    throw new ValidationError(
      'Care plan ID is required.'
    );
  }

  const existing =
    await repository.findCarePlanById(
      carePlanId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Care plan '${carePlanId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteCarePlan(
      carePlanId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Care plan '${carePlanId}' was not found in this organization.`
    );
  }

  return mapCarePlanRowToDomain(
    row
  );
}