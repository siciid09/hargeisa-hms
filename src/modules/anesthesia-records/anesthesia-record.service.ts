import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAnesthesiaRecordSchema,
  searchAnesthesiaRecordsSchema,
  updateAnesthesiaRecordSchema,
} from './anesthesia-record.validation';

import {
  anesthesiaAssessmentBelongsToPatientAndOrganization,
  createAnesthesiaRecord,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findAnesthesiaRecordById,
  noteBelongsToOrganization,
  patientBelongsToOrganization,
  procedureBelongsToPatientAndOrganization,
  searchAnesthesiaRecords,
  staffBelongsToOrganization,
  updateAnesthesiaRecord,
} from './anesthesia-record.repository';

import {
  mapAnesthesiaRecordRowToDomain,
} from './anesthesia-record.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaRecordService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createAnesthesiaRecordSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia record data.',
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

  if (data.assessmentId) {
    const assessmentValid =
      await anesthesiaAssessmentBelongsToPatientAndOrganization(
        data.assessmentId,
        data.patientId,
        organizationId
      );

    if (!assessmentValid) {
      throw new NotFoundError(
        'Anesthesia assessment was not found for this patient and organization.'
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
    await createAnesthesiaRecord(
      organizationId,
      data
    );

  return mapAnesthesiaRecordRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getAnesthesiaRecordService(
  organizationId: string,
  anesthesiaRecordId: string
) {
  const row =
    await findAnesthesiaRecordById(
      organizationId,
      anesthesiaRecordId
    );

  if (!row) {
    throw new NotFoundError(
      `Anesthesia record '${anesthesiaRecordId}' was not found.`
    );
  }

  return mapAnesthesiaRecordRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchAnesthesiaRecordsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchAnesthesiaRecordsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia record search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchAnesthesiaRecords(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapAnesthesiaRecordRowToDomain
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

export async function updateAnesthesiaRecordService(
  organizationId: string,
  anesthesiaRecordId: string,
  input: unknown
) {
  const parsed =
    updateAnesthesiaRecordSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia record update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findAnesthesiaRecordById(
      organizationId,
      anesthesiaRecordId
    );

  if (!existing) {
    throw new NotFoundError(
      `Anesthesia record '${anesthesiaRecordId}' was not found.`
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

  const procedureId =
    data.procedureId !==
    undefined
      ? data.procedureId
      : typeof existing.metadata?.procedureId ===
          'string'
        ? existing.metadata.procedureId
        : null;

  const assessmentId =
    data.assessmentId !==
    undefined
      ? data.assessmentId
      : typeof existing.metadata?.assessmentId ===
          'string'
        ? existing.metadata.assessmentId
        : null;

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

  const signedAt =
    data.signedAt !==
    undefined
      ? data.signedAt
      : existing.signed_at;

  const finalStatus =
    data.status ??
    existing.status;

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

  if (assessmentId) {
    const assessmentValid =
      await anesthesiaAssessmentBelongsToPatientAndOrganization(
        assessmentId,
        patientId,
        organizationId
      );

    if (!assessmentValid) {
      throw new NotFoundError(
        'Anesthesia assessment was not found for this patient and organization.'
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

  const finalStart =
    data.anesthesiaStart !==
    undefined
      ? data.anesthesiaStart
      : typeof existing.metadata?.anesthesiaStart ===
          'string'
        ? existing.metadata.anesthesiaStart
        : null;

  const finalEnd =
    data.anesthesiaEnd !==
    undefined
      ? data.anesthesiaEnd
      : typeof existing.metadata?.anesthesiaEnd ===
          'string'
        ? existing.metadata.anesthesiaEnd
        : null;

  if (
    finalStart &&
    finalEnd
  ) {
    const start =
      new Date(
        finalStart
      ).getTime();

    const end =
      new Date(
        finalEnd
      ).getTime();

    if (end < start) {
      throw new ValidationError(
        'anesthesiaEnd must not be earlier than anesthesiaStart.'
      );
    }
  }

  const row =
    await updateAnesthesiaRecord(
      organizationId,
      anesthesiaRecordId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Anesthesia record '${anesthesiaRecordId}' was not found.`
    );
  }

  return mapAnesthesiaRecordRowToDomain(
    row
  );
}