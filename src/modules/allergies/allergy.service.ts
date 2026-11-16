import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import { recordAuditEvent, resolveActorStaffId } from '@/modules/audit/audit.writer';

import {
  createAllergySchema,
  updateAllergySchema,
  allergySearchSchema,
} from './allergy.validation';

import {
  mapAllergyRowToDomain,
} from './allergy.mapper';

import * as repository
  from './allergy.repository';

import type {
  Allergy,
  AllergyListResult,
  CreateAllergyDTO,
} from './allergy.types';

export async function createAllergyService(
  organizationId: string,
  payload: unknown,
  authUserId: string
): Promise<Allergy> {
  const validation =
    createAllergySchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid allergy data.',
      validation.error.issues
    );
  }

  const data: CreateAllergyDTO =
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

  const recordedBy = await resolveActorStaffId(organizationId, authUserId);
  if (!recordedBy) throw new ForbiddenError('Your account must be linked to organization staff to record an allergy.');

  if (recordedBy) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        recordedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${recordedBy}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createAllergy({
      ...data,
      recordedBy,
    });

  await recordAuditEvent({ organizationId, authUserId, action: 'ALLERGY_CREATED', entityType: 'allergies', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id ?? undefined, newValues: { clinicalStatus: row.clinical_status, verificationStatus: row.verification_status } });

  return mapAllergyRowToDomain(
    row
  );
}

async function findAppUserIdByAuthUserId(
  authUserId: string
): Promise<string | null> {
  const { query } =
    await import('@/lib/database');

  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.app_users
        WHERE auth_user_id = $1
        LIMIT 1;
      `,
      [authUserId]
    );

  return result.rows[0]?.id ?? null;
}

async function findStaffIdByAppUserId(
  appUserId: string,
  organizationId: string
): Promise<string | null> {
  const { query } =
    await import('@/lib/database');

  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE
          user_id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        appUserId,
        organizationId,
      ]
    );

  return result.rows[0]?.id ?? null;
}

export async function getAllergyService(
  organizationId: string,
  allergyId: string
): Promise<Allergy> {
  if (!allergyId) {
    throw new ValidationError(
      'Allergy ID is required.'
    );
  }

  const row =
    await repository.findAllergyById(
      allergyId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Allergy '${allergyId}' was not found in this organization.`
    );
  }

  return mapAllergyRowToDomain(
    row
  );
}

export async function searchAllergiesService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<AllergyListResult> {
  const validation =
    allergySearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid allergy search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    substanceCode,
    substanceName,
    allergyType,
    clinicalStatus,
    verificationStatus,
    criticality,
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
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchAllergies(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        substanceCode,
        substanceName,
        allergyType,
        clinicalStatus,
        verificationStatus,
        criticality,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapAllergyRowToDomain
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

export async function updateAllergyService(
  organizationId: string,
  allergyId: string,
  payload: unknown,
  authUserId: string
): Promise<Allergy> {
  if (!allergyId) {
    throw new ValidationError(
      'Allergy ID is required.'
    );
  }

  const validation =
    updateAllergySchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid allergy update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findAllergyById(
      allergyId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Allergy '${allergyId}' was not found in this organization.`
    );
  }

  const data = { ...validation.data, recordedBy: existing.recorded_by };

  if (data.encounterId) {
    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        data.encounterId,
        existing.patient_id,
        organizationId
      );

    if (!encounterMatchesPatient) {
      throw new ValidationError(
        'The encounter does not belong to the allergy patient.'
      );
    }
  }

  const targetRecordedBy =
    data.recordedBy !== undefined
      ? data.recordedBy
      : existing.recorded_by;

  if (targetRecordedBy) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        targetRecordedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${targetRecordedBy}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateAllergy(
      allergyId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Allergy '${allergyId}' was not found in this organization.`
    );
  }

  await recordAuditEvent({ organizationId, authUserId, action: 'ALLERGY_UPDATED', entityType: 'allergies', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id ?? undefined, oldValues: { clinicalStatus: existing.clinical_status, verificationStatus: existing.verification_status }, newValues: { clinicalStatus: row.clinical_status, verificationStatus: row.verification_status } });

  return mapAllergyRowToDomain(
    row
  );
}

export async function deleteAllergyService(
  organizationId: string,
  allergyId: string,
  authUserId: string
): Promise<Allergy> {
  if (!allergyId) {
    throw new ValidationError(
      'Allergy ID is required.'
    );
  }

  const row =
    await repository.deleteAllergy(
      allergyId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Allergy '${allergyId}' was not found in this organization.`
    );
  }

  await recordAuditEvent({ organizationId, authUserId, action: 'ALLERGY_DELETED', entityType: 'allergies', entityId: row.id, patientId: row.patient_id, encounterId: row.encounter_id ?? undefined, oldValues: { clinicalStatus: row.clinical_status, verificationStatus: row.verification_status } });

  return mapAllergyRowToDomain(
    row
  );
}
