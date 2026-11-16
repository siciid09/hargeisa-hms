import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const text100 = z
  .string()
  .trim()
  .max(100)
  .nullable()
  .optional();

const text255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const text1000 = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createConditionSchema =
  z.object({
    patientId:
      uuidSchema,

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    codeSystem:
      text100,

    code:
      text255,

    name:
      z
        .string()
        .trim()
        .min(1)
        .max(255),

    category:
      text100,

    clinicalStatus:
      text100,

    verificationStatus:
      text100,

    severity:
      text100,

    onsetAt:
      dateTimeSchema
        .nullable()
        .optional(),

    abatementAt:
      dateTimeSchema
        .nullable()
        .optional(),

    diagnosedBy:
      uuidSchema
        .nullable()
        .optional(),

    note:
      text1000,

    metadata:
      metadataSchema
        .default({}),
  })
  .refine(
    (data) => {
      if (
        data.onsetAt == null ||
        data.abatementAt == null
      ) {
        return true;
      }

      return (
        data.onsetAt <=
        data.abatementAt
      );
    },
    {
      message:
        'onsetAt must be earlier than or equal to abatementAt.',
      path: ['onsetAt'],
    }
  );

export const updateConditionSchema =
  z.object({
    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    codeSystem:
      text100,

    code:
      text255,

    name:
      z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional(),

    category:
      text100,

    clinicalStatus:
      text100,

    verificationStatus:
      text100,

    severity:
      text100,

    onsetAt:
      dateTimeSchema
        .nullable()
        .optional(),

    abatementAt:
      dateTimeSchema
        .nullable()
        .optional(),

    diagnosedBy:
      uuidSchema
        .nullable()
        .optional(),

    note:
      text1000,

    metadata:
      metadataSchema
        .optional(),
  })
  .refine(
    (data) => {
      if (
        data.onsetAt == null ||
        data.abatementAt == null
      ) {
        return true;
      }

      return (
        data.onsetAt <=
        data.abatementAt
      );
    },
    {
      message:
        'onsetAt must be earlier than or equal to abatementAt.',
      path: ['onsetAt'],
    }
  );

export const conditionSearchSchema =
  z.object({
    patientId:
      uuidSchema
        .optional(),

    encounterId:
      uuidSchema
        .optional(),

    codeSystem:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    code:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    name:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    category:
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

    severity:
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