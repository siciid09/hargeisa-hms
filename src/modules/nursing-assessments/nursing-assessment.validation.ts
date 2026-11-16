import { z } from "zod";

const uuidSchema = z.string().uuid();

const nullableString = z
  .string()
  .trim()
  .nullable()
  .optional();

const metadataSchema = z
  .record(z.string(), z.unknown())
  .optional();

export const createNursingAssessmentSchema = z.object({
  patientId: uuidSchema,

  encounterId: uuidSchema,

  admissionId: uuidSchema
    .nullable()
    .optional(),

  assessmentType: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional(),

  assessedByStaffId: uuidSchema,

  assessedAt: z.coerce
    .date()
    .optional(),

  summary: nullableString,

  fallRisk: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional(),

  pressureInjuryRisk: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional(),

  nutritionRisk: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional(),

  mobilityStatus: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional(),

  careNeeds: nullableString,

  metadata: metadataSchema,
});

export const updateNursingAssessmentSchema = z
  .object({
    assessmentType: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    summary: nullableString,

    fallRisk: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    pressureInjuryRisk: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    nutritionRisk: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    mobilityStatus: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    careNeeds: nullableString,

    metadata: metadataSchema,
  })
  .strict();

export const nursingAssessmentListSchema = z.object({
  patientId: uuidSchema.optional(),

  encounterId: uuidSchema.optional(),

  admissionId: uuidSchema.optional(),

  assessedByStaffId: uuidSchema.optional(),

  assessmentType: z
    .string()
    .trim()
    .optional(),

  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50),

  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0),
});