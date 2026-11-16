import {
  NotFoundError,
  ValidationError,
} from "@/lib/errors";

import {
  createNursingAssessmentSchema,
  nursingAssessmentListSchema,
  updateNursingAssessmentSchema,
} from "./nursing-assessment.validation";

import {
  mapNursingAssessmentRow,
} from "./nursing-assessment.mapper";

import * as repository from "./nursing-assessment.repository";

export async function createNursingAssessment(
  organizationId: string,
  payload: unknown
) {
  const parsed =
    createNursingAssessmentSchema.safeParse(
      payload
    );

  if (!parsed.success) {
    throw new ValidationError(
      "Invalid nursing assessment data.",
      parsed.error.issues
    );
  }

  const data = parsed.data;

  const patient =
    await repository.findPatientInOrganization(
      organizationId,
      data.patientId
    );

  if (!patient) {
    throw new NotFoundError(
      `Patient '${data.patientId}' was not found in this organization.`
    );
  }

  const encounter =
    await repository.findEncounterInOrganization(
      organizationId,
      data.encounterId
    );

  if (!encounter) {
    throw new NotFoundError(
      `Encounter '${data.encounterId}' was not found in this organization.`
    );
  }

  if (
    encounter.patient_id !==
    data.patientId
  ) {
    throw new ValidationError(
      "The assessment patient does not match the encounter patient."
    );
  }

  const staff =
    await repository.findStaffInOrganization(
      organizationId,
      data.assessedByStaffId
    );

  if (!staff) {
    throw new NotFoundError(
      `Staff '${data.assessedByStaffId}' was not found in this organization.`
    );
  }

  if (data.admissionId) {
    const admission =
      await repository.findAdmissionInOrganization(
        organizationId,
        data.admissionId
      );

    if (!admission) {
      throw new NotFoundError(
        `Admission '${data.admissionId}' was not found in this organization.`
      );
    }

    if (
      admission.encounter_id !==
      data.encounterId
    ) {
      throw new ValidationError(
        "The admission does not belong to the selected encounter."
      );
    }

    if (
      admission.patient_id !==
      data.patientId
    ) {
      throw new ValidationError(
        "The admission does not belong to the selected patient."
      );
    }
  }

  const row =
    await repository.createNursingAssessment(
      data
    );

  return mapNursingAssessmentRow(row);
}

export async function getNursingAssessment(
  organizationId: string,
  nursingAssessmentId: string
) {
  const row =
    await repository.findNursingAssessmentById(
      organizationId,
      nursingAssessmentId
    );

  if (!row) {
    throw new NotFoundError(
      `Nursing assessment '${nursingAssessmentId}' was not found.`
    );
  }

  return mapNursingAssessmentRow(row);
}

export async function listNursingAssessments(
  organizationId: string,
  rawFilters: unknown
) {
  const parsed =
    nursingAssessmentListSchema.safeParse(
      rawFilters
    );

  if (!parsed.success) {
    throw new ValidationError(
      "Invalid nursing assessment filters.",
      parsed.error.issues
    );
  }

  const result =
    await repository.listNursingAssessments(
      organizationId,
      parsed.data
    );

  return {
    items: result.rows.map(
      mapNursingAssessmentRow
    ),
    total: result.total,
    limit: parsed.data.limit,
    offset: parsed.data.offset,
  };
}

export async function updateNursingAssessment(
  organizationId: string,
  nursingAssessmentId: string,
  payload: unknown
) {
  const parsed =
    updateNursingAssessmentSchema.safeParse(
      payload
    );

  if (!parsed.success) {
    throw new ValidationError(
      "Invalid nursing assessment update data.",
      parsed.error.issues
    );
  }

  const existing =
    await repository.findNursingAssessmentById(
      organizationId,
      nursingAssessmentId
    );

  if (!existing) {
    throw new NotFoundError(
      `Nursing assessment '${nursingAssessmentId}' was not found.`
    );
  }

  const row =
    await repository.updateNursingAssessment(
      organizationId,
      nursingAssessmentId,
      parsed.data
    );

  if (!row) {
    throw new NotFoundError(
      `Nursing assessment '${nursingAssessmentId}' was not found.`
    );
  }

  return mapNursingAssessmentRow(row);
}

export async function deleteNursingAssessment(
  organizationId: string,
  nursingAssessmentId: string
) {
  const deleted =
    await repository.deleteNursingAssessment(
      organizationId,
      nursingAssessmentId
    );

  if (!deleted) {
    throw new NotFoundError(
      `Nursing assessment '${nursingAssessmentId}' was not found.`
    );
  }

  return {
    deleted: true,
    id: nursingAssessmentId,
  };
}