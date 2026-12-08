import { planTitleProblem } from '@/lib/real-text';
import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const nullableText2000 = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

const statusSchema = z
  .string()
  .trim()
  .min(1)
  .max(50);

const intentSchema = z
  .string()
  .trim()
  .max(100)
  .nullable()
  .optional();

export const createCarePlanSchema = z
  .object({
    patientId:
      uuidSchema,

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    title:
      z
        .string()
        .trim()
        .min(1)
        .max(255)
        .superRefine((value, context) => {
          const problem = planTitleProblem(value);
          if (problem) context.addIssue({ code: 'custom', message: problem });
        }),
    description:
      nullableText2000,

    status:
      statusSchema
        .default('active'),

    intent:
      intentSchema,

    startsAt:
      dateTimeSchema
        .nullable()
        .optional(),

    endsAt:
      dateTimeSchema
        .nullable()
        .optional(),

    authorStaffId:
      uuidSchema
        .nullable()
        .optional(),

    metadata:
      metadataSchema
        .default({}),
  })
  .refine(
    (data) => {
      if (
        data.startsAt == null ||
        data.endsAt == null
      ) {
        return true;
      }

      return (
        data.startsAt <=
        data.endsAt
      );
    },
    {
      message:
        'startsAt must be earlier than or equal to endsAt.',
      path: ['startsAt'],
    }
  );

export const updateCarePlanSchema = z
  .object({
    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    title:
      z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional(),

    description:
      nullableText2000,

    status:
      statusSchema
        .optional(),

    intent:
      intentSchema,

    startsAt:
      dateTimeSchema
        .nullable()
        .optional(),

    endsAt:
      dateTimeSchema
        .nullable()
        .optional(),

    authorStaffId:
      uuidSchema
        .nullable()
        .optional(),

    metadata:
      metadataSchema
        .optional(),
  })
  .refine(
    (data) => {
      if (
        data.startsAt == null ||
        data.endsAt == null
      ) {
        return true;
      }

      return (
        data.startsAt <=
        data.endsAt
      );
    },
    {
      message:
        'startsAt must be earlier than or equal to endsAt.',
      path: ['startsAt'],
    }
  );

export const carePlanSearchSchema =
  z
    .object({
      patientId:
        uuidSchema
          .optional(),

      encounterId:
        uuidSchema
          .optional(),

      authorStaffId:
        uuidSchema
          .optional(),

      status:
        z
          .string()
          .trim()
          .max(50)
          .optional(),

      intent:
        z
          .string()
          .trim()
          .max(100)
          .optional(),

      startsFrom:
        dateTimeSchema
          .optional(),

      startsTo:
        dateTimeSchema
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
    })
    .refine(
      (data) => {
        if (
          data.startsFrom == null ||
          data.startsTo == null
        ) {
          return true;
        }

        return (
          data.startsFrom <=
          data.startsTo
        );
      },
      {
        message:
          'startsFrom must be earlier than or equal to startsTo.',
        path: ['startsFrom'],
      }
    );