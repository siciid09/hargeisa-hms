import { z } from 'zod';

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable();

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

export const createAnesthesiaAssessmentSchema =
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

    procedureId:
      optionalUuid,

    assessmentStatus:
      optionalText(100),

    anesthesiaType:
      optionalText(100),

    airwayAssessment:
      optionalText(4000),

    airwayRisk:
      optionalText(500),

    asaClass:
      optionalText(50),

    allergiesReviewed:
      z.boolean().optional().nullable(),

    medicationReviewCompleted:
      z.boolean().optional().nullable(),

    previousAnesthesiaIssues:
      optionalText(4000),

    relevantMedicalHistory:
      optionalText(8000),

    cardiacAssessment:
      optionalText(4000),

    pulmonaryAssessment:
      optionalText(4000),

    neurologicalAssessment:
      optionalText(4000),

    renalAssessment:
      optionalText(4000),

    hepaticAssessment:
      optionalText(4000),

    bleedingRisk:
      optionalText(500),

    fastingStatus:
      optionalText(500),

    aspirationRisk:
      optionalText(500),

    infectionRisk:
      optionalText(500),

    pregnancyStatus:
      optionalText(500),

    airwayPlan:
      optionalText(4000),

    monitoringPlan:
      optionalText(4000),

    postoperativePlan:
      optionalText(4000),

    anesthesiaConsentStatus:
      optionalText(100),

    anesthesiaPlan:
      optionalText(5000),

    specialConsiderations:
      optionalText(5000),

    metadata:
      metadataSchema.optional(),
  }).superRefine(
    (data, ctx) => {
      if (
        data.status === 'signed' &&
        !data.signedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['signedAt'],
          message:
            'signedAt is required when status is signed.',
        });
      }

      if (
        data.signedAt &&
        !data.signedBy
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['signedBy'],
          message:
            'signedBy is required when signedAt is provided.',
        });
      }
    }
  );

export const updateAnesthesiaAssessmentSchema =
  z.object({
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

    procedureId:
      optionalUuid,

    assessmentStatus:
      optionalText(100),

    anesthesiaType:
      optionalText(100),

    airwayAssessment:
      optionalText(4000),

    airwayRisk:
      optionalText(500),

    asaClass:
      optionalText(50),

    allergiesReviewed:
      z.boolean().optional().nullable(),

    medicationReviewCompleted:
      z.boolean().optional().nullable(),

    previousAnesthesiaIssues:
      optionalText(4000),

    relevantMedicalHistory:
      optionalText(8000),

    cardiacAssessment:
      optionalText(4000),

    pulmonaryAssessment:
      optionalText(4000),

    neurologicalAssessment:
      optionalText(4000),

    renalAssessment:
      optionalText(4000),

    hepaticAssessment:
      optionalText(4000),

    bleedingRisk:
      optionalText(500),

    fastingStatus:
      optionalText(500),

    aspirationRisk:
      optionalText(500),

    infectionRisk:
      optionalText(500),

    pregnancyStatus:
      optionalText(500),

    airwayPlan:
      optionalText(4000),

    monitoringPlan:
      optionalText(4000),

    postoperativePlan:
      optionalText(4000),

    anesthesiaConsentStatus:
      optionalText(100),

    anesthesiaPlan:
      optionalText(5000),

    specialConsiderations:
      optionalText(5000),

    metadata:
      metadataSchema.optional(),
  })
  .refine(
    (value) =>
      Object.keys(value).length > 0,
    {
      message:
        'At least one field must be provided for update.',
    }
  )
  .superRefine(
    (data, ctx) => {
      if (
        data.status === 'signed' &&
        !data.signedAt
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['signedAt'],
          message:
            'signedAt is required when status is signed.',
        });
      }

      if (
        data.signedAt &&
        !data.signedBy
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['signedBy'],
          message:
            'signedBy is required when signedAt is provided.',
        });
      }
    }
  );

export const searchAnesthesiaAssessmentsSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    procedureId:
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
        .max(100)
        .optional(),

    anesthesiaType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    asaClass:
      z
        .string()
        .trim()
        .max(50)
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

export type CreateAnesthesiaAssessmentInput =
  z.infer<
    typeof createAnesthesiaAssessmentSchema
  >;

export type UpdateAnesthesiaAssessmentInput =
  z.infer<
    typeof updateAnesthesiaAssessmentSchema
  >;

export type SearchAnesthesiaAssessmentsInput =
  z.infer<
    typeof searchAnesthesiaAssessmentsSchema
  >;