import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createTriageAssessmentSchema,
  updateTriageAssessmentSchema,
  triageAssessmentSearchSchema,
} from './triage-assessment.validation';

import {
  mapTriageAssessmentRowToDomain,
} from './triage-assessment.mapper';

import * as repository
  from './triage-assessment.repository';

import type {
  CreateTriageAssessmentDTO,
  TriageAssessment,
  TriageAssessmentListResult,
} from './triage-assessment.types';

export async function createTriageAssessmentService(
  organizationId: string,
  payload: unknown
): Promise<TriageAssessment> {
  const validation =
    createTriageAssessmentSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid triage assessment data.',
      validation.error.issues
    );
  }

  const data:
    CreateTriageAssessmentDTO =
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

  const encounterMatches =
    await repository.encounterMatchesPatient(
      data.encounterId,
      data.patientId,
      organizationId
    );

  if (!encounterMatches) {
    throw new ValidationError(
      'The encounter does not belong to the selected patient.'
    );
  }

  if (
    data.assessedByStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.assessedByStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Assessed-by staff '${data.assessedByStaffId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createTriageAssessment(
      data
    );

  return mapTriageAssessmentRowToDomain(
    row
  );
}

export async function getTriageAssessmentService(
  organizationId: string,
  triageAssessmentId: string
): Promise<TriageAssessment> {
  if (!triageAssessmentId) {
    throw new ValidationError(
      'Triage assessment ID is required.'
    );
  }

  const row =
    await repository.findTriageAssessmentById(
      triageAssessmentId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Triage assessment '${triageAssessmentId}' was not found in this organization.`
    );
  }

  return mapTriageAssessmentRowToDomain(
    row
  );
}

export async function searchTriageAssessmentsService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<TriageAssessmentListResult> {
  const validation =
    triageAssessmentSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid triage assessment search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    triageLevel,
    arrivalMode,
    assessedByStaffId,
    consciousnessLevel,
    assessedFrom,
    assessedTo,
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

    if (
      targetPatientId &&
      !(await repository.encounterMatchesPatient(
        encounterId,
        targetPatientId,
        organizationId
      ))
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    assessedByStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        assessedByStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Assessed-by staff '${assessedByStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchTriageAssessments(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        triageLevel,
        arrivalMode,
        assessedByStaffId,
        consciousnessLevel,
        assessedFrom,
        assessedTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapTriageAssessmentRowToDomain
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

export async function updateTriageAssessmentService(
  organizationId: string,
  triageAssessmentId: string,
  payload: unknown
): Promise<TriageAssessment> {
  const validation =
    updateTriageAssessmentSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid triage assessment update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findTriageAssessmentById(
      triageAssessmentId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Triage assessment '${triageAssessmentId}' was not found in this organization.`
    );
  }

  const data =
    validation.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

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

  const encounterMatches =
    await repository.encounterMatchesPatient(
      encounterId,
      patientId,
      organizationId
    );

  if (!encounterMatches) {
    throw new ValidationError(
      'The encounter does not belong to the selected patient.'
    );
  }

  if (
    data.assessedByStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.assessedByStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Assessed-by staff '${data.assessedByStaffId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateTriageAssessment(
      triageAssessmentId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Triage assessment '${triageAssessmentId}' was not found in this organization.`
    );
  }

  return mapTriageAssessmentRowToDomain(
    row
  );
}

export async function deleteTriageAssessmentService(
  organizationId: string,
  triageAssessmentId: string
): Promise<TriageAssessment> {
  const existing =
    await repository.findTriageAssessmentById(
      triageAssessmentId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Triage assessment '${triageAssessmentId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteTriageAssessment(
      triageAssessmentId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Triage assessment '${triageAssessmentId}' was not found in this organization.`
    );
  }

  return mapTriageAssessmentRowToDomain(
    row
  );
}

export async function getTriageAssessmentScopeService(
  organizationId: string,
  triageAssessmentId: string
) {
  return repository.findTriageAssessmentScope(
    triageAssessmentId,
    organizationId
  );
}