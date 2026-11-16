import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const nullableText100 = z
  .string()
  .trim()
  .max(100)
  .nullable()
  .optional();

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const nullableText1000 = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createAllergySchema = z.object({
  patientId: uuidSchema,

  encounterId:
    uuidSchema
      .nullable()
      .optional(),

  substanceCode:
    nullableText255,

  substanceName:
    z
      .string()
      .trim()
      .min(1)
      .max(255),

  allergyType:
    nullableText100,

  clinicalStatus:
    nullableText100,

  verificationStatus:
    nullableText100,

  criticality:
    nullableText100,

  reactionSummary:
    nullableText1000,

  onsetAt:
    dateTimeSchema
      .nullable()
      .optional(),

  recordedBy:
    uuidSchema
      .nullable()
      .optional(),

  note:
    nullableText1000,

  metadata:
    metadataSchema.default({}),
});

export const updateAllergySchema = z.object({
  encounterId:
    uuidSchema
      .nullable()
      .optional(),

  substanceCode:
    nullableText255,

  substanceName:
    z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional(),

  allergyType:
    nullableText100,

  clinicalStatus:
    nullableText100,

  verificationStatus:
    nullableText100,

  criticality:
    nullableText100,

  reactionSummary:
    nullableText1000,

  onsetAt:
    dateTimeSchema
      .nullable()
      .optional(),

  recordedBy:
    uuidSchema
      .nullable()
      .optional(),

  note:
    nullableText1000,

  metadata:
    metadataSchema.optional(),
});

export const allergySearchSchema = z.object({
  patientId:
    uuidSchema
      .optional(),

  encounterId:
    uuidSchema
      .optional(),

  substanceCode:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  substanceName:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  allergyType:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  clinicalStatus:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  verificationStatus:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  criticality:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  q:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  page:
    z.coerce
      .number()
      .int()
      .min(1)
      .default(1),

  limit:
    z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
});