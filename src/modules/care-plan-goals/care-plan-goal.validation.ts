import { z } from 'zod';

const uuidSchema = z.uuid();

const dateSchema = z
  .string()
  .date();

const statusSchema = z
  .string()
  .trim()
  .min(1)
  .max(50);

const descriptionSchema = z
  .string()
  .trim()
  .min(1)
  .max(2000);

const textSchema = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .optional();

export const createCarePlanGoalSchema = z.object({
  carePlanId: uuidSchema,

  description:
    descriptionSchema,

  targetValue:
    textSchema,

  targetDate:
    dateSchema
      .nullable()
      .optional(),

  status:
    statusSchema
      .default('active'),

  outcome:
    textSchema,
});

export const updateCarePlanGoalSchema = z.object({
  description:
    descriptionSchema
      .optional(),

  targetValue:
    textSchema,

  targetDate:
    dateSchema
      .nullable()
      .optional(),

  status:
    statusSchema
      .optional(),

  outcome:
    textSchema,
});

export const carePlanGoalSearchSchema = z
  .object({
    carePlanId:
      uuidSchema
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    targetDateFrom:
      dateSchema
        .optional(),

    targetDateTo:
      dateSchema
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
        !data.targetDateFrom ||
        !data.targetDateTo
      ) {
        return true;
      }

      return (
        data.targetDateFrom <=
        data.targetDateTo
      );
    },
    {
      message:
        'targetDateFrom must be earlier than or equal to targetDateTo.',
      path: [
        'targetDateFrom',
      ],
    }
  );