import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createConditionSchema,
  updateConditionSchema,
  conditionSearchSchema,
} from './condition.validation';

import {
  mapConditionRowToDomain,
} from './condition.mapper';

import * as repository
  from './condition.repository';

import type {
  Condition,
  ConditionListResult,
  CreateConditionDTO,
} from './condition.types';

export async function createConditionService(
  organizationId: string,
  payload: unknown
): Promise<Condition> {
  const validation =
    createConditionSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid condition data.',
      validation.error.issues
    );
  }

  const data: CreateConditionDTO =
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
        'The encounter does not belong to the selected patient and organization.'
      );
    }
  }

  if (data.diagnosedBy) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.diagnosedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${data.diagnosedBy}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createCondition(
      data
    );

  return mapConditionRowToDomain(
    row
  );
}

export async function getConditionService(
  organizationId: string,
  conditionId: string
): Promise<Condition> {
  if (!conditionId) {
    throw new ValidationError(
      'Condition ID is required.'
    );
  }

  const row =
    await repository.findConditionById(
      conditionId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Condition '${conditionId}' was not found in this organization.`
    );
  }

  return mapConditionRowToDomain(
    row
  );
}

export async function searchConditionsService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<ConditionListResult> {
  const validation =
    conditionSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid condition search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    codeSystem,
    code,
    name,
    category,
    clinicalStatus,
    verificationStatus,
    severity,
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
    const encounterExists =
      await repository.encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${encounterId}' was not found in this organization.`
      );
    }

    if (targetPatientId) {
      const matches =
        await repository.encounterBelongsToPatient(
          encounterId,
          targetPatientId,
          organizationId
        );

      if (!matches) {
        throw new ValidationError(
          'The encounter does not belong to the selected patient.'
        );
      }
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchConditions(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        codeSystem,
        code,
        name,
        category,
        clinicalStatus,
        verificationStatus,
        severity,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapConditionRowToDomain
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

export async function updateConditionService(
  organizationId: string,
  conditionId: string,
  payload: unknown
): Promise<Condition> {
  if (!conditionId) {
    throw new ValidationError(
      'Condition ID is required.'
    );
  }

  const validation =
    updateConditionSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid condition update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findConditionById(
      conditionId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Condition '${conditionId}' was not found in this organization.`
    );
  }

  const data =
    validation.data;

  if (data.encounterId) {
    const matches =
      await repository.encounterBelongsToPatient(
        data.encounterId,
        existing.patient_id,
        organizationId
      );

    if (!matches) {
      throw new ValidationError(
        'The encounter does not belong to the condition patient.'
      );
    }
  }

  const targetDiagnosedBy =
    data.diagnosedBy !== undefined
      ? data.diagnosedBy
      : existing.diagnosed_by;

  if (targetDiagnosedBy) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        targetDiagnosedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${targetDiagnosedBy}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateCondition(
      conditionId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Condition '${conditionId}' was not found in this organization.`
    );
  }

  return mapConditionRowToDomain(
    row
  );
}

export async function deleteConditionService(
  organizationId: string,
  conditionId: string
): Promise<Condition> {
  if (!conditionId) {
    throw new ValidationError(
      'Condition ID is required.'
    );
  }

  const row =
    await repository.deleteCondition(
      conditionId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Condition '${conditionId}' was not found in this organization.`
    );
  }

  return mapConditionRowToDomain(
    row
  );
}