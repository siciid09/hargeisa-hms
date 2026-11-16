import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAnesthesiaRecoverySchema,
  searchAnesthesiaRecoveriesSchema,
  updateAnesthesiaRecoverySchema,
} from './anesthesia-recovery.validation';

import {
  anesthesiaRecordBelongsToPatientAndOrganization,
  createAnesthesiaRecovery,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findAnesthesiaRecoveryById,
  noteBelongsToOrganization,
  patientBelongsToOrganization,
  procedureBelongsToPatientAndOrganization,
  searchAnesthesiaRecoveries,
  staffBelongsToOrganization,
  updateAnesthesiaRecovery,
} from './anesthesia-recovery.repository';

import {
  mapAnesthesiaRecoveryRowToDomain,
} from './anesthesia-recovery.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaRecoveryService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createAnesthesiaRecoverySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia recovery data.',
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
    data.anesthesiaRecordId
  ) {
    const valid =
      await anesthesiaRecordBelongsToPatientAndOrganization(
        data.anesthesiaRecordId,
        data.patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Anesthesia record was not found for this patient and organization.'
      );
    }
  }

  if (data.procedureId) {
    const valid =
      await procedureBelongsToPatientAndOrganization(
        data.procedureId,
        data.patientId,
        organizationId
      );

    if (!valid) {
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
    await createAnesthesiaRecovery(
      organizationId,
      data
    );

  return mapAnesthesiaRecoveryRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET ONE
 * ============================================================
 */

export async function getAnesthesiaRecoveryService(
  organizationId: string,
  recoveryId: string
) {
  const row =
    await findAnesthesiaRecoveryById(
      organizationId,
      recoveryId
    );

  if (!row) {
    throw new NotFoundError(
      `Anesthesia recovery '${recoveryId}' was not found.`
    );
  }

  return mapAnesthesiaRecoveryRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchAnesthesiaRecoveriesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchAnesthesiaRecoveriesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia recovery search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchAnesthesiaRecoveries(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapAnesthesiaRecoveryRowToDomain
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

export async function updateAnesthesiaRecoveryService(
  organizationId: string,
  recoveryId: string,
  input: unknown
) {
  const parsed =
    updateAnesthesiaRecoverySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid anesthesia recovery update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findAnesthesiaRecoveryById(
      organizationId,
      recoveryId
    );

  if (!existing) {
    throw new NotFoundError(
      `Anesthesia recovery '${recoveryId}' was not found.`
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

  const anesthesiaRecordId =
    data.anesthesiaRecordId !==
    undefined
      ? data.anesthesiaRecordId
      : typeof existing.metadata?.anesthesiaRecordId ===
          'string'
        ? existing.metadata.anesthesiaRecordId
        : null;

  const procedureId =
    data.procedureId !==
    undefined
      ? data.procedureId
      : typeof existing.metadata?.procedureId ===
          'string'
        ? existing.metadata.procedureId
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

  if (
    anesthesiaRecordId
  ) {
    const valid =
      await anesthesiaRecordBelongsToPatientAndOrganization(
        anesthesiaRecordId,
        patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Anesthesia record was not found for this patient and organization.'
      );
    }
  }

  if (procedureId) {
    const valid =
      await procedureBelongsToPatientAndOrganization(
        procedureId,
        patientId,
        organizationId
      );

    if (!valid) {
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

  const existingRecoveryStart =
    typeof existing.metadata?.recoveryStart ===
      'string'
      ? existing.metadata.recoveryStart
      : null;

  const existingRecoveryEnd =
    typeof existing.metadata?.recoveryEnd ===
      'string'
      ? existing.metadata.recoveryEnd
      : null;

  const finalRecoveryStart =
    data.recoveryStart !==
      undefined
      ? data.recoveryStart
      : existingRecoveryStart;

  const finalRecoveryEnd =
    data.recoveryEnd !==
      undefined
      ? data.recoveryEnd
      : existingRecoveryEnd;

  if (
    finalRecoveryStart &&
    finalRecoveryEnd
  ) {
    const start =
      new Date(
        finalRecoveryStart
      ).getTime();

    const end =
      new Date(
        finalRecoveryEnd
      ).getTime();

    if (end < start) {
      throw new ValidationError(
        'recoveryEnd must not be earlier than recoveryStart.'
      );
    }
  }

  const row =
    await updateAnesthesiaRecovery(
      organizationId,
      recoveryId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Anesthesia recovery '${recoveryId}' was not found.`
    );
  }

  return mapAnesthesiaRecoveryRowToDomain(
    row
  );
}