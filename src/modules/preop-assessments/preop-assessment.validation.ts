import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max);

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({
    offset: true,
  })
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createPreopAssessmentSchema =
  z.object({
    patientId:
      z.uuid(),

    encounterId:
      optionalUuid,

    authorStaffId:
      optionalUuid,

    title:
      optionalText(300),

    body:
      requiredText(20000),

    status:
      requiredText(50)
        .optional(),

    signedAt:
      optionalDateTime,

    signedBy:
      optionalUuid,

    amendedFromNoteId:
      optionalUuid,

    confidential:
      z.boolean().optional(),

    surgeryCaseId:
      optionalUuid,

    assessmentStatus:
      optionalText(50),

    procedurePlanned:
      optionalText(500),

    indication:
      optionalText(4000),

    anesthesiaPlan:
      optionalText(4000),

    allergiesReviewed:
      z.boolean().optional().nullable(),

    medicationsReviewed:
      z.boolean().optional().nullable(),

    fastingConfirmed:
      z.boolean().optional().nullable(),

    consentConfirmed:
      z.boolean().optional().nullable(),

    airwayAssessment:
      optionalText(4000),

    cardiacRisk:
      optionalText(100),

    pulmonaryRisk:
      optionalText(100),

    bleedingRisk:
      optionalText(100),

    infectionRisk:
      optionalText(100),

    asaClass:
      optionalText(50),

    specialPrecautions:
      optionalText(5000),

    clearanceStatus:
      optionalText(100),

    clearanceNotes:
      optionalText(5000),

    metadata:
      metadataSchema.optional(),
  });

export const updatePreopAssessmentSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      authorStaffId:
        optionalUuid,

      title:
        optionalText(300),

      body:
        requiredText(20000)
          .optional(),

      status:
        requiredText(50)
          .optional(),

      signedAt:
        optionalDateTime,

      signedBy:
        optionalUuid,

      amendedFromNoteId:
        optionalUuid,

      confidential:
        z.boolean().optional(),

      surgeryCaseId:
        optionalUuid,

      assessmentStatus:
        optionalText(50),

      procedurePlanned:
        optionalText(500),

      indication:
        optionalText(4000),

      anesthesiaPlan:
        optionalText(4000),

      allergiesReviewed:
        z.boolean().optional().nullable(),

      medicationsReviewed:
        z.boolean().optional().nullable(),

      fastingConfirmed:
        z.boolean().optional().nullable(),

      consentConfirmed:
        z.boolean().optional().nullable(),

      airwayAssessment:
        optionalText(4000),

      cardiacRisk:
        optionalText(100),

      pulmonaryRisk:
        optionalText(100),

      bleedingRisk:
        optionalText(100),

      infectionRisk:
        optionalText(100),

      asaClass:
        optionalText(50),

      specialPrecautions:
        optionalText(5000),

      clearanceStatus:
        optionalText(100),

      clearanceNotes:
        optionalText(5000),

      metadata:
        metadataSchema.optional(),
    })
    .refine(
      (value) =>
        Object.keys(value).length >
        0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchPreopAssessmentsSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    surgeryCaseId:
      z.uuid().optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    authorStaffId:
      z.uuid().optional(),

    assessmentStatus:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    clearanceStatus:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    limit:
      z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(50),

    offset:
      z.coerce
        .number()
        .int()
        .min(0)
        .default(0),
  });

export type CreatePreopAssessmentInput =
  z.infer<
    typeof createPreopAssessmentSchema
  >;

export type UpdatePreopAssessmentInput =
  z.infer<
    typeof updatePreopAssessmentSchema
  >;

export type SearchPreopAssessmentsInput =
  z.infer<
    typeof searchPreopAssessmentsSchema
  >;