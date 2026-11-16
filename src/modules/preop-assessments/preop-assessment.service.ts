import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createPreopAssessmentSchema,
  searchPreopAssessmentsSchema,
  updatePreopAssessmentSchema,
} from './preop-assessment.validation';

import {
  createPreopAssessment,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findPreopAssessmentById,
  noteBelongsToOrganization,
  patientBelongsToOrganization,
  searchPreopAssessments,
  staffBelongsToOrganization,
  surgeryCaseBelongsToPatientAndOrganization,
  updatePreopAssessment,
} from './preop-assessment.repository';

import {
  mapPreopAssessmentRowToDomain,
} from './preop-assessment.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createPreopAssessmentService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createPreopAssessmentSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid pre-op assessment data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const patientValid =
    await patientBelongsToOrganization(
      data.patientId,
      organizationId
    );

  if (!patientValid) {
    throw new NotFoundError(
      'Patient was not found in this organization.'
    );
  }

  if (data.encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        data.encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    const patientMatch =
      await encounterBelongsToPatient(
        data.encounterId,
        data.patientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.authorStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.authorStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Author staff member was not found in this organization.'
      );
    }
  }

  if (data.signedBy) {
    const staffValid =
      await staffBelongsToOrganization(
        data.signedBy,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Signing staff member was not found in this organization.'
      );
    }
  }

  if (
    data.amendedFromNoteId
  ) {
    const noteValid =
      await noteBelongsToOrganization(
        data.amendedFromNoteId,
        organizationId
      );

    if (!noteValid) {
      throw new NotFoundError(
        'The note being amended was not found in this organization.'
      );
    }
  }

  if (
    data.surgeryCaseId
  ) {
    const surgeryValid =
      await surgeryCaseBelongsToPatientAndOrganization(
        data.surgeryCaseId,
        data.patientId,
        organizationId
      );

    if (!surgeryValid) {
      throw new NotFoundError(
        'Surgery case was not found for this patient and organization.'
      );
    }
  }

  if (
    data.status ===
      'signed' &&
    !data.signedAt
  ) {
    throw new ValidationError(
      'signedAt is required when status is signed.'
    );
  }

  if (
    data.signedAt &&
    !data.signedBy
  ) {
    throw new ValidationError(
      'signedBy is required when signedAt is provided.'
    );
  }

  const row =
    await createPreopAssessment(
      organizationId,
      data
    );

  return mapPreopAssessmentRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET ONE
 * ============================================================
 */

export async function getPreopAssessmentService(
  organizationId: string,
  assessmentId: string
) {
  const row =
    await findPreopAssessmentById(
      organizationId,
      assessmentId
    );

  if (!row) {
    throw new NotFoundError(
      `Pre-op assessment '${assessmentId}' was not found.`
    );
  }

  return mapPreopAssessmentRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchPreopAssessmentsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchPreopAssessmentsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid pre-op assessment search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchPreopAssessments(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapPreopAssessmentRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updatePreopAssessmentService(
  organizationId: string,
  assessmentId: string,
  input: unknown
) {
  const parsed =
    updatePreopAssessmentSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid pre-op assessment update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findPreopAssessmentById(
      organizationId,
      assessmentId
    );

  if (!existing) {
    throw new NotFoundError(
      `Pre-op assessment '${assessmentId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const authorStaffId =
    data.authorStaffId !==
    undefined
      ? data.authorStaffId
      : existing.author_staff_id;

  const signedBy =
    data.signedBy !==
    undefined
      ? data.signedBy
      : existing.signed_by;

  const surgeryCaseId =
    data.surgeryCaseId !==
    undefined
      ? data.surgeryCaseId
      : typeof existing.metadata?.surgeryCaseId ===
          'string'
        ? existing.metadata.surgeryCaseId
        : null;

  const finalStatus =
    data.status ??
    existing.status;

  const signedAt =
    data.signedAt !==
    undefined
      ? data.signedAt
      : existing.signed_at;

  const patientValid =
    await patientBelongsToOrganization(
      patientId,
      organizationId
    );

  if (!patientValid) {
    throw new NotFoundError(
      'Patient was not found in this organization.'
    );
  }

  if (encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    const patientMatch =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (authorStaffId) {
    const valid =
      await staffBelongsToOrganization(
        authorStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Author staff member was not found in this organization.'
      );
    }
  }

  if (signedBy) {
    const valid =
      await staffBelongsToOrganization(
        signedBy,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Signing staff member was not found in this organization.'
      );
    }
  }

  if (
    data.amendedFromNoteId
  ) {
    const valid =
      await noteBelongsToOrganization(
        data.amendedFromNoteId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The note being amended was not found in this organization.'
      );
    }
  }

  if (surgeryCaseId) {
    const valid =
      await surgeryCaseBelongsToPatientAndOrganization(
        surgeryCaseId,
        patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Surgery case was not found for this patient and organization.'
      );
    }
  }

  if (
    finalStatus ===
      'signed' &&
    !signedAt
  ) {
    throw new ValidationError(
      'signedAt is required when status is signed.'
    );
  }

  if (
    signedAt &&
    !signedBy
  ) {
    throw new ValidationError(
      'signedBy is required when signedAt is provided.'
    );
  }

  const row =
    await updatePreopAssessment(
      organizationId,
      assessmentId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Pre-op assessment '${assessmentId}' was not found.`
    );
  }

  return mapPreopAssessmentRowToDomain(
    row
  );
}