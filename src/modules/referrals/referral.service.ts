import { realTextProblem } from '@/lib/real-text';
import { z } from 'zod';

import { transaction } from '@/lib/database';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import {
  createReferralSchema,
  updateReferralSchema,
  referralSearchSchema,
} from './referral.validation';

import {
  appendReferralNote,
  planReferralTransition,
  type ReferralAction,
} from './referral.workflow';

const referralIdSchema = z.uuid();

const referralActionBodySchema = z
  .object({
    reason: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

import {
  mapReferralRowToDomain,
} from './referral.mapper';

import * as repository
  from './referral.repository';

import type {
  CreateReferralDTO,
  Referral,
  ReferralListResult,
} from './referral.types';

export async function createReferralService(
  organizationId: string,
  payload: unknown
): Promise<Referral> {
  const parsed =
    createReferralSchema.safeParse(
      payload
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid referral data.',
      parsed.error.issues
    );
  }

  const data:
    CreateReferralDTO =
      { ...parsed.data };

  // Note 120: the reason must be real words ("bkbkj" was accepted before).
  const reasonProblem = realTextProblem(data.reason, 'Reason for referral', 5);
  if (reasonProblem) throw new ValidationError(reasonProblem, [{ path: ['reason'], message: reasonProblem }]);
  // Note 121: the type follows "Refer to": a department here is Internal, another facility is External.
  const toHere = Boolean(data.toDepartmentId);
  if (!data.referralType) data.referralType = toHere ? 'internal' : 'external';
  else if (toHere && data.referralType === 'external') throw new ValidationError('A referral to a department in this hospital is Internal, not External.', [{ path: ['referralType'], message: 'Choose Internal for a department in this hospital.' }]);
  else if (!toHere && data.referralType === 'internal') throw new ValidationError('A referral to another facility is External, not Internal.', [{ path: ['referralType'], message: 'Choose External for another facility.' }]);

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
    const encounterExists =
      await repository.encounterBelongsToOrganization(
        data.encounterId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${data.encounterId}' was not found in this organization.`
      );
    }

    const matches =
      await repository.encounterMatchesPatient(
        data.encounterId,
        data.patientId,
        organizationId
      );

    if (!matches) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (data.serviceRequestId) {
    const serviceRequestExists =
      await repository.serviceRequestBelongsToOrganization(
        data.serviceRequestId,
        organizationId
      );

    if (!serviceRequestExists) {
      throw new NotFoundError(
        `Service request '${data.serviceRequestId}' was not found in this organization.`
      );
    }

    const matches =
      await repository.serviceRequestMatchesPatient(
        data.serviceRequestId,
        data.patientId,
        organizationId
      );

    if (!matches) {
      throw new ValidationError(
        'The service request does not belong to the selected patient.'
      );
    }
  }

  if (
    data.fromDepartmentId
  ) {
    const valid =
      await repository.departmentBelongsToOrganization(
        data.fromDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `From-department '${data.fromDepartmentId}' was not found in this organization.`
      );
    }
  }

  if (
    data.toDepartmentId
  ) {
    const valid =
      await repository.departmentBelongsToOrganization(
        data.toDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `To-department '${data.toDepartmentId}' was not found in this organization.`
      );
    }
  }

  if (
    data.referredByStaffId
  ) {
    const valid =
      await repository.staffBelongsToOrganization(
        data.referredByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Referring staff '${data.referredByStaffId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createReferral(
      data
    );

  return mapReferralRowToDomain(
    row
  );
}

export async function getReferralService(
  organizationId: string,
  referralId: string
): Promise<Referral> {
  if (!referralId) {
    throw new ValidationError(
      'Referral ID is required.'
    );
  }

  const row =
    await repository.findReferralById(
      referralId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Referral '${referralId}' was not found in this organization.`
    );
  }

  return mapReferralRowToDomain(
    row
  );
}

export async function searchReferralsService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<ReferralListResult> {
  const parsed =
    referralSearchSchema.safeParse(
      queryParams
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid referral search parameters.',
      parsed.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    serviceRequestId,
    referralType,
    fromDepartmentId,
    toDepartmentId,
    toOrganizationName,
    referredByStaffId,
    priority,
    status,
    referredFrom,
    referredTo,
    q,
    id,
    page,
    limit,
  } = parsed.data;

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
    const valid =
      await repository.encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Encounter '${encounterId}' was not found in this organization.`
      );
    }
  }

  if (serviceRequestId) {
    const valid =
      await repository.serviceRequestBelongsToOrganization(
        serviceRequestId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Service request '${serviceRequestId}' was not found in this organization.`
      );
    }
  }

  if (fromDepartmentId) {
    const valid =
      await repository.departmentBelongsToOrganization(
        fromDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `From-department '${fromDepartmentId}' was not found in this organization.`
      );
    }
  }

  if (toDepartmentId) {
    const valid =
      await repository.departmentBelongsToOrganization(
        toDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `To-department '${toDepartmentId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchReferrals(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        serviceRequestId,
        referralType,
        fromDepartmentId,
        toDepartmentId,
        toOrganizationName,
        referredByStaffId,
        priority,
        status,
        referredFrom,
        referredTo,
        q,
        id,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapReferralRowToDomain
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

export async function updateReferralService(
  organizationId: string,
  referralId: string,
  payload: unknown
): Promise<Referral> {
  const parsed =
    updateReferralSchema.safeParse(
      payload
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid referral update data.',
      parsed.error.issues
    );
  }

  const existing =
    await repository.findReferralById(
      referralId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Referral '${referralId}' was not found in this organization.`
    );
  }

  const data =
    parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const serviceRequestId =
    data.serviceRequestId !==
    undefined
      ? data.serviceRequestId
      : existing.service_request_id;

  if (
    !(await repository.patientBelongsToOrganization(
      patientId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Patient '${patientId}' was not found in this organization.`
    );
  }

  if (encounterId) {
    if (
      !(await repository.encounterBelongsToOrganization(
        encounterId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Encounter '${encounterId}' was not found in this organization.`
      );
    }

    if (
      !(await repository.encounterMatchesPatient(
        encounterId,
        patientId,
        organizationId
      ))
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (serviceRequestId) {
    if (
      !(await repository.serviceRequestBelongsToOrganization(
        serviceRequestId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Service request '${serviceRequestId}' was not found in this organization.`
      );
    }

    if (
      !(await repository.serviceRequestMatchesPatient(
        serviceRequestId,
        patientId,
        organizationId
      ))
    ) {
      throw new ValidationError(
        'The service request does not belong to the selected patient.'
      );
    }
  }

  if (
    data.fromDepartmentId
  ) {
    if (
      !(await repository.departmentBelongsToOrganization(
        data.fromDepartmentId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `From-department '${data.fromDepartmentId}' was not found in this organization.`
      );
    }
  }

  if (
    data.toDepartmentId
  ) {
    if (
      !(await repository.departmentBelongsToOrganization(
        data.toDepartmentId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `To-department '${data.toDepartmentId}' was not found in this organization.`
      );
    }
  }

  if (
    data.referredByStaffId
  ) {
    if (
      !(await repository.staffBelongsToOrganization(
        data.referredByStaffId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Referring staff '${data.referredByStaffId}' was not found in this organization.`
      );
    }
  }

  const currentStatus =
    data.status ??
    existing.status;

  const normalizedData = {
    ...data,
  };

  if (
    currentStatus ===
      'accepted' &&
    data.acceptedAt ===
      undefined
  ) {
    normalizedData.acceptedAt =
      new Date().toISOString();
  }

  if (
    currentStatus ===
      'completed' &&
    data.completedAt ===
      undefined
  ) {
    normalizedData.completedAt =
      new Date().toISOString();
  }

  if (
    data.status !==
      undefined &&
    currentStatus !==
      'accepted' &&
    currentStatus !==
      'completed'
  ) {
    if (
      data.acceptedAt ===
        undefined
    ) {
      normalizedData.acceptedAt =
        null;
    }

    if (
      data.completedAt ===
        undefined
    ) {
      normalizedData.completedAt =
        null;
    }
  }

  const row =
    await repository.updateReferral(
      referralId,
      organizationId,
      normalizedData
    );

  if (!row) {
    throw new NotFoundError(
      `Referral '${referralId}' was not found in this organization.`
    );
  }

  return mapReferralRowToDomain(
    row
  );
}

export async function deleteReferralService(
  organizationId: string,
  referralId: string
): Promise<Referral> {
  const existing =
    await repository.findReferralById(
      referralId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Referral '${referralId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteReferral(
      referralId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Referral '${referralId}' was not found in this organization.`
    );
  }

  return mapReferralRowToDomain(
    row
  );
}

export async function getReferralScopeService(
  organizationId: string,
  referralId: string
) {
  return repository.findReferralScope(
    referralId,
    organizationId
  );
}
/**
 * Move a referral through its lifecycle (accept / decline / complete / cancel).
 * The status change and its audit entry are written in one transaction; a
 * concurrent change by someone else is rejected with a conflict, not overwritten.
 * Permission for the action is checked by the controller before this is called.
 */
export async function transitionReferralService(
  organizationId: string,
  authUserId: string,
  referralId: string,
  action: ReferralAction,
  body: unknown,
  now: Date = new Date()
): Promise<Referral> {
  const parsedId = referralIdSchema.safeParse(referralId);
  if (!parsedId.success) {
    throw new ValidationError('Referral id must be a valid identifier.');
  }
  const parsedBody = referralActionBodySchema.safeParse(body ?? {});
  if (!parsedBody.success) {
    throw new ValidationError(
      parsedBody.error.issues[0]?.message ?? 'Invalid referral action data.',
      parsedBody.error.issues
    );
  }
  const reason = parsedBody.data.reason ?? null;

  return transaction(async (client) => {
    const current = await repository.lockReferralForTransition(client, referralId, organizationId);
    if (!current) {
      throw new NotFoundError(`Referral '${referralId}' was not found in this organization.`);
    }

    const planned = planReferralTransition(current.status, action, reason, now);
    if (!planned.ok) {
      if (planned.code === 'INVALID_TRANSITION') throw new ConflictError(planned.message);
      throw new ValidationError(planned.message);
    }

    const updated = await repository.applyReferralTransition(client, referralId, current.status, {
      status: planned.plan.to,
      acceptedAt: planned.plan.acceptedAt,
      completedAt: planned.plan.completedAt,
      notes: appendReferralNote(current.notes, planned.plan.noteLine),
    });
    if (!updated) {
      throw new ConflictError('This referral was changed by someone else. Reload and try again.');
    }

    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: `referral.${action}`,
      entityType: 'referral',
      entityId: referralId,
      patientId: current.patient_id,
      encounterId: current.encounter_id ?? undefined,
      oldValues: { status: current.status },
      newValues: {
        status: updated.status,
        acceptedAt: updated.accepted_at,
        completedAt: updated.completed_at,
      },
      reason: reason ?? undefined,
    });

    return mapReferralRowToDomain(updated);
  });
}
