import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAnesthesiaAssessmentSchema,
  searchAnesthesiaAssessmentsSchema,
  updateAnesthesiaAssessmentSchema,
} from './anesthesia-assessment.validation';

import {
  createAnesthesiaAssessment,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findAnesthesiaAssessmentById,
  noteBelongsToOrganization,
  patientBelongsToOrganization,
  procedureBelongsToPatientAndOrganization,
  searchAnesthesiaAssessments,
  staffBelongsToOrganization,
  updateAnesthesiaAssessment,
} from './anesthesia-assessment.repository';

import {
  mapAnesthesiaAssessmentRowToDomain,
} from './anesthesia-assessment.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaAssessmentService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createAnesthesiaAssessmentSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia assessment data.',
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

  if (data.procedureId) {
    const procedureValid =
      await procedureBelongsToPatientAndOrganization(
        data.procedureId,
        data.patientId,
        organizationId
      );

    if (!procedureValid) {
      throw new NotFoundError(
        'Procedure was not found for this patient and organization.'
      );
    }
  }

  if (data.authorStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.authorStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Author staff member was not found in this organization.'
      );
    }
  }

  if (data.signedBy) {
    const valid =
      await staffBelongsToOrganization(
        data.signedBy,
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

  const row =
    await createAnesthesiaAssessment(
      organizationId,
      data
    );

  return mapAnesthesiaAssessmentRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET ONE
 * ============================================================
 */

export async function getAnesthesiaAssessmentService(
  organizationId: string,
  assessmentId: string
) {
  const row =
    await findAnesthesiaAssessmentById(
      organizationId,
      assessmentId
    );

  if (!row) {
    throw new NotFoundError(
      `Anesthesia assessment '${assessmentId}' was not found.`
    );
  }

  return mapAnesthesiaAssessmentRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchAnesthesiaAssessmentsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchAnesthesiaAssessmentsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia assessment search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchAnesthesiaAssessments(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapAnesthesiaAssessmentRowToDomain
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

export async function updateAnesthesiaAssessmentService(
  organizationId: string,
  assessmentId: string,
  input: unknown
) {
  const parsed =
    updateAnesthesiaAssessmentSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia assessment update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findAnesthesiaAssessmentById(
      organizationId,
      assessmentId
    );

  if (!existing) {
    throw new NotFoundError(
      `Anesthesia assessment '${assessmentId}' was not found.`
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

  const procedureId =
    data.procedureId !==
    undefined
      ? data.procedureId
      : typeof existing.metadata?.procedureId ===
          'string'
        ? existing.metadata.procedureId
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

  if (procedureId) {
    const procedureValid =
      await procedureBelongsToPatientAndOrganization(
        procedureId,
        patientId,
        organizationId
      );

    if (!procedureValid) {
      throw new NotFoundError(
        'Procedure was not found for this patient and organization.'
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

  if (
    finalStatus === 'signed' &&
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
    await updateAnesthesiaAssessment(
      organizationId,
      assessmentId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Anesthesia assessment '${assessmentId}' was not found.`
    );
  }

  return mapAnesthesiaAssessmentRowToDomain(
    row
  );
}