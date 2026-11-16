import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import { recordAuditEvent, resolveActorStaffId } from '@/modules/audit/audit.writer';

import {
  createClinicalNoteSchema,
  updateClinicalNoteSchema,
  clinicalNoteSearchSchema,
} from './clinical-note.validation';

import {
  mapClinicalNoteRowToDomain,
} from './clinical-note.mapper';

import * as repository
  from './clinical-note.repository';

import type {
  ClinicalNote,
  ClinicalNoteListResult,
  CreateClinicalNoteDTO,
  UpdateClinicalNoteDTO,
} from './clinical-note.types';

export async function createClinicalNoteService(
  organizationId: string,
  payload: unknown,
  authUserId: string
): Promise<ClinicalNote> {
  const actorStaffId = await resolveActorStaffId(organizationId, authUserId);
  if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to author a clinical note.');
  const submitted = typeof payload === 'object' && payload !== null ? payload as Record<string, unknown> : {};
  if (typeof submitted.noteType === 'string' && submitted.noteType.toLowerCase().startsWith('nursing')) {
    throw new ForbiddenError('Use the audited Nursing note workflow for Nursing note types.');
  }
  const requestedStatus = typeof submitted.status === 'string' ? submitted.status : 'final';
  const signer = requestedStatus === 'final' || requestedStatus === 'amended'
    ? { signedAt: new Date().toISOString(), signedBy: actorStaffId }
    : { signedAt: null, signedBy: null };
  const validation =
    createClinicalNoteSchema.safeParse(
      { ...submitted, authorStaffId: actorStaffId, ...signer }
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid clinical note data.',
      validation.error.issues
    );
  }

  const data: CreateClinicalNoteDTO = validation.data;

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

  if (
    data.encounterId
  ) {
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

  if (
    data.authorStaffId
  ) {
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

  if (
    data.signedBy
  ) {
    const signerExists =
      await repository.staffBelongsToOrganization(
        data.signedBy,
        organizationId
      );

    if (!signerExists) {
      throw new NotFoundError(
        `Signing staff '${data.signedBy}' was not found in this organization.`
      );
    }
  }

  if (
    data.amendedFromNoteId
  ) {
    const sourceExists =
      await repository.amendmentSourceExists(
        data.amendedFromNoteId,
        data.patientId,
        organizationId
      );

    if (!sourceExists) {
      throw new NotFoundError(
        `Original clinical note '${data.amendedFromNoteId}' was not found for this patient.`
      );
    }

    if (
      data.amendedFromNoteId ===
      undefined
    ) {
      throw new ValidationError(
        'Invalid amendment source.'
      );
    }
  }

  const row =
    await repository.createClinicalNote(
      data
    );

  await recordAuditEvent({
    organizationId,
    authUserId,
    action: 'CLINICAL_NOTE_CREATED',
    entityType: 'clinical_notes',
    entityId: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id ?? undefined,
    newValues: { status: row.status, noteType: row.note_type },
  });

  return mapClinicalNoteRowToDomain(
    row
  );
}

export async function getClinicalNoteService(
  organizationId: string,
  clinicalNoteId: string
): Promise<ClinicalNote> {
  if (!clinicalNoteId) {
    throw new ValidationError(
      'Clinical note ID is required.'
    );
  }

  const row =
    await repository.findClinicalNoteById(
      clinicalNoteId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Clinical note '${clinicalNoteId}' was not found in this organization.`
    );
  }

  return mapClinicalNoteRowToDomain(
    row
  );
}

export async function searchClinicalNotesService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<ClinicalNoteListResult> {
  const validation =
    clinicalNoteSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid clinical note search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    authorStaffId,
    noteType,
    status,
    confidential,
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

  if (
    targetPatientId
  ) {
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

  if (
    encounterId
  ) {
    if (
      targetPatientId
    ) {
      const encounterMatches =
        await repository.encounterBelongsToPatient(
          encounterId,
          targetPatientId,
          organizationId
        );

      if (!encounterMatches) {
        throw new ValidationError(
          'The encounter does not belong to the selected patient.'
        );
      }
    }
  }

  if (
    authorStaffId
  ) {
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
    await repository.searchClinicalNotes(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        authorStaffId,
        noteType,
        status,
        confidential,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapClinicalNoteRowToDomain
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

export async function updateClinicalNoteService(
  organizationId: string,
  clinicalNoteId: string,
  payload: unknown,
  authUserId: string
): Promise<ClinicalNote> {
  if (!clinicalNoteId) {
    throw new ValidationError(
      'Clinical note ID is required.'
    );
  }

  const actorStaffId = await resolveActorStaffId(organizationId, authUserId);
  if (!actorStaffId) throw new ForbiddenError('Your account must be linked to organization staff to update a clinical note.');
  const submitted = typeof payload === 'object' && payload !== null ? payload as Record<string, unknown> : {};
  const requestedStatus = typeof submitted.status === 'string' ? submitted.status : undefined;
  const signer = requestedStatus === 'final' || requestedStatus === 'amended'
    ? { signedAt: new Date().toISOString(), signedBy: actorStaffId }
    : { signedAt: null, signedBy: null };
  const validation =
    updateClinicalNoteSchema.safeParse(
      { ...submitted, authorStaffId: undefined, ...signer }
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid clinical note update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findClinicalNoteById(
      clinicalNoteId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Clinical note '${clinicalNoteId}' was not found in this organization.`
    );
  }

  if (existing.note_type.toLowerCase().startsWith('nursing')) {
    throw new ForbiddenError('Use the audited Nursing note workflow to edit or amend Nursing notes.');
  }

  if (existing.status !== 'draft') {
    throw new ValidationError('Only draft clinical notes can be edited. Create a separate amendment for a signed note.');
  }

  const data: UpdateClinicalNoteDTO = {
    ...validation.data,
    authorStaffId: existing.author_staff_id,
  };

  const targetEncounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  if (
    targetEncounterId
  ) {
    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        targetEncounterId,
        existing.patient_id,
        organizationId
      );

    if (!encounterMatchesPatient) {
      throw new ValidationError(
        'The encounter does not belong to the note patient.'
      );
    }
  }

  const targetAuthor =
    data.authorStaffId !== undefined
      ? data.authorStaffId
      : existing.author_staff_id;

  if (
    targetAuthor
  ) {
    const authorExists =
      await repository.staffBelongsToOrganization(
        targetAuthor,
        organizationId
      );

    if (!authorExists) {
      throw new NotFoundError(
        `Author staff '${targetAuthor}' was not found in this organization.`
      );
    }
  }

  const targetSigner =
    data.signedBy !== undefined
      ? data.signedBy
      : existing.signed_by;

  if (
    targetSigner
  ) {
    const signerExists =
      await repository.staffBelongsToOrganization(
        targetSigner,
        organizationId
      );

    if (!signerExists) {
      throw new NotFoundError(
        `Signing staff '${targetSigner}' was not found in this organization.`
      );
    }
  }

  if (
    data.amendedFromNoteId
  ) {
    const sourceExists =
      await repository.amendmentSourceExists(
        data.amendedFromNoteId,
        existing.patient_id,
        organizationId
      );

    if (!sourceExists) {
      throw new NotFoundError(
        `Original clinical note '${data.amendedFromNoteId}' was not found for this patient.`
      );
    }

    if (
      data.amendedFromNoteId ===
      clinicalNoteId
    ) {
      throw new ValidationError(
        'A clinical note cannot amend itself.'
      );
    }
  }

  const finalStatus =
    data.status ??
    existing.status;

  const finalSignedAt =
    data.signedAt !== undefined
      ? data.signedAt
      : existing.signed_at instanceof Date
        ? existing.signed_at.toISOString()
        : existing.signed_at;

  const finalSignedBy =
    data.signedBy !== undefined
      ? data.signedBy
      : existing.signed_by;

  if (
    finalStatus === 'final' ||
    finalStatus === 'amended'
  ) {
    if (!finalSignedAt) {
      throw new ValidationError(
        'Final or amended notes must have signedAt.'
      );
    }

    if (!finalSignedBy) {
      throw new ValidationError(
        'Final or amended notes must have signedBy.'
      );
    }
  }

  if (
    finalStatus === 'draft'
  ) {
    if (finalSignedAt) {
      throw new ValidationError(
        'A draft clinical note cannot have signedAt.'
      );
    }

    if (finalSignedBy) {
      throw new ValidationError(
        'A draft clinical note cannot have signedBy.'
      );
    }
  }

  const row =
    await repository.updateClinicalNote(
      clinicalNoteId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Clinical note '${clinicalNoteId}' was not found in this organization.`
    );
  }

  await recordAuditEvent({
    organizationId,
    authUserId,
    action: 'CLINICAL_NOTE_UPDATED',
    entityType: 'clinical_notes',
    entityId: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id ?? undefined,
    oldValues: { status: existing.status },
    newValues: { status: row.status },
  });

  return mapClinicalNoteRowToDomain(
    row
  );
}

export async function deleteClinicalNoteService(
  organizationId: string,
  clinicalNoteId: string,
  authUserId: string
): Promise<ClinicalNote> {
  if (!clinicalNoteId) {
    throw new ValidationError(
      'Clinical note ID is required.'
    );
  }

  const existing =
    await repository.findClinicalNoteById(
      clinicalNoteId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Clinical note '${clinicalNoteId}' was not found in this organization.`
    );
  }

  if (existing.note_type.toLowerCase().startsWith('nursing')) {
    throw new ForbiddenError('Nursing notes must be retained and corrected through the audited Nursing workflow.');
  }

  if (existing.status !== 'draft') {
    throw new ValidationError('Only draft clinical notes can be deleted. Signed notes must be retained and amended through a new note.');
  }

  const row =
    await repository.deleteClinicalNote(
      clinicalNoteId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Clinical note '${clinicalNoteId}' was not found in this organization.`
    );
  }

  await recordAuditEvent({
    organizationId,
    authUserId,
    action: 'CLINICAL_NOTE_DELETED',
    entityType: 'clinical_notes',
    entityId: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id ?? undefined,
    oldValues: { status: row.status },
  });

  return mapClinicalNoteRowToDomain(
    row
  );
}
