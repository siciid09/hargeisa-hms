import { assertDischargeAllowed } from '@/modules/billing/stay-settlement';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createDischargeSchema,
  updateDischargeSchema,
  dischargeSearchSchema,
  dischargeAdmissionIdSchema,
} from './discharge.validation';

import {
  mapDischargeRowToDomain,
} from './discharge.mapper';

import * as repository
  from './discharge.repository';

import type {
  Discharge,
  DischargeListResult,
  UpdateDischargeDTO,
} from './discharge.types';

export async function createDischargeService(
  organizationId: string,
  authUserId: string,
  admissionId: string,
  payload: unknown
): Promise<Discharge> {
  if (!dischargeAdmissionIdSchema.safeParse(admissionId).success) throw new ValidationError('Invalid admission ID.');
  const validation =
    createDischargeSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid discharge data.',
      validation.error.issues
    );
  }

  const data = validation.data;

  const admission = await repository.findAdmissionScope(admissionId, organizationId);

  if (!admission) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }
  if (admission.status !== 'admitted') throw new ConflictError('Only an admitted patient can be discharged.');
  // Owner decision 3: discharge with a balance needs approval from a billing officer or finance manager.
  await assertDischargeAllowed(organizationId, admissionId);

  const existing =
    await repository.findDischargeByAdmissionId(
      organizationId,
      admissionId
    );

  if (existing) {
    throw new ConflictError(
      `Admission '${admissionId}' already has a discharge record.`
    );
  }

  try {
    const row =
      await repository.createDischarge(
        organizationId,
        authUserId,
        {
          ...data,
          admissionId,
          patientId: admission.patient_id,
          encounterId: admission.encounter_id,
        }
      );

    return mapDischargeRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Admission '${admissionId}' already has a discharge record.`
      );
    }

    throw error;
  }
}

export async function getDischargeService(
  organizationId: string,
  dischargeId: string
): Promise<Discharge> {
  const row =
    await repository.findDischargeById(
      organizationId,
      dischargeId
    );

  if (!row) {
    throw new NotFoundError(
      `Discharge '${dischargeId}' was not found in this organization.`
    );
  }

  return mapDischargeRowToDomain(
    row
  );
}

export async function searchDischargesService(
  organizationId: string,
  queryParams: unknown
): Promise<DischargeListResult> {
  const validation =
    dischargeSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid discharge search parameters.',
      validation.error.issues
    );
  }

  const {
    admissionId,
    patientId,
    encounterId,
    dischargedByStaffId,
    disposition,
    dischargedFrom,
    dischargedTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    admissionId
  ) {
    const admission =
      await repository.findAdmissionScope(
        admissionId,
        organizationId
      );

    if (!admission) {
      throw new NotFoundError(
        `Admission '${admissionId}' was not found in this organization.`
      );
    }

    if (
      patientId &&
      admission.patient_id !==
        patientId
    ) {
      throw new ValidationError(
        'The selected patient does not match the admission.'
      );
    }

    if (
      encounterId &&
      admission.encounter_id !==
        encounterId
    ) {
      throw new ValidationError(
        'The selected encounter does not match the admission.'
      );
    }
  }

  if (
    patientId
  ) {
    const patientExists =
      await repository.patientBelongsToOrganization(
        patientId,
        organizationId
      );

    if (!patientExists) {
      throw new NotFoundError(
        `Patient '${patientId}' was not found in this organization.`
      );
    }
  }

  if (
    dischargedByStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        dischargedByStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${dischargedByStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchDischarges(
      organizationId,
      {
        admissionId,
        patientId,
        encounterId,
        dischargedByStaffId,
        disposition,
        dischargedFrom,
        dischargedTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapDischargeRowToDomain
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

export async function updateDischargeService(
  organizationId: string,
  dischargeId: string,
  payload: unknown
): Promise<Discharge> {
  const validation =
    updateDischargeSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid discharge update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findDischargeById(
      organizationId,
      dischargeId
    );

  if (!existing) {
    throw new NotFoundError(
      `Discharge '${dischargeId}' was not found in this organization.`
    );
  }

  const data:
    UpdateDischargeDTO =
      validation.data;

  const admissionId =
    data.admissionId ??
    existing.admission_id;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId ??
    existing.encounter_id;

  const admission =
    await repository.findAdmissionScope(
      admissionId,
      organizationId
    );

  if (!admission) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }

  if (
    admission.patient_id !==
    patientId
  ) {
    throw new ValidationError(
      'The discharge patient does not match the admission patient.'
    );
  }

  if (
    admission.encounter_id !==
    encounterId
  ) {
    throw new ValidationError(
      'The discharge encounter does not match the admission encounter.'
    );
  }

  if (
    data.dischargedByStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.dischargedByStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Staff '${data.dischargedByStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    admissionId !==
    existing.admission_id
  ) {
    const dischargeForAdmission =
      await repository.findDischargeByAdmissionId(
        organizationId,
        admissionId
      );

    if (
      dischargeForAdmission &&
      dischargeForAdmission.id !==
        dischargeId
    ) {
      throw new ConflictError(
        `Admission '${admissionId}' already has a discharge record.`
      );
    }
  }

  try {
    const row =
      await repository.updateDischarge(
        organizationId,
        dischargeId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Discharge '${dischargeId}' was not found in this organization.`
      );
    }

    return mapDischargeRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'The selected admission already has a discharge record.'
      );
    }

    throw error;
  }
}

export async function deleteDischargeService(
  organizationId: string,
  dischargeId: string
): Promise<Discharge> {
  const existing =
    await repository.findDischargeById(
      organizationId,
      dischargeId
    );

  if (!existing) {
    throw new NotFoundError(
      `Discharge '${dischargeId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteDischarge(
      organizationId,
      dischargeId
    );

  if (!row) {
    throw new NotFoundError(
      `Discharge '${dischargeId}' was not found in this organization.`
    );
  }

  return mapDischargeRowToDomain(
    row
  );
}

function isPostgreSQLError(
  error: unknown
): error is {
  code?: string;
} {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error
  );
}

export async function getDischargeByAdmissionService(
  organizationId: string,
  admissionId: string
): Promise<Discharge | null> {
  if (!dischargeAdmissionIdSchema.safeParse(admissionId).success) throw new ValidationError('Invalid admission ID.');
  const admission = await repository.findAdmissionScope(admissionId, organizationId);
  if (!admission) throw new NotFoundError(`Admission '${admissionId}' was not found in this organization.`);
  const row = await repository.findDischargeByAdmissionId(organizationId, admissionId);
  // An admission that has not been discharged yet is a normal state, not an error:
  // answer 200 with null so screens show "Not discharged yet".
  if (!row) return null;
  return mapDischargeRowToDomain(row);
}
