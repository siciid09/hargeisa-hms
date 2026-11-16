import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional();

export const createLabOrderSchema = z.object({
  serviceRequestId:
    z.uuid(),

  patientId:
    z.uuid(),

  encounterId:
    optionalUuid,

  testId:
    optionalUuid,

  testIds: z.array(z.uuid()).min(1).max(50).optional(),

  status: z.literal('draft').optional(),

  orderedAt:
    optionalDateTime,

  specimenRequired:
    z
      .boolean()
      .optional(),

  instructions:
    z
      .string()
      .trim()
      .max(4000)
      .optional()
      .nullable(),
}).superRefine((data, ctx) => {
  if (!data.testId && (!data.testIds || data.testIds.length === 0)) {
    ctx.addIssue({ code: 'custom', path: ['testIds'], message: 'At least one laboratory test must be selected.' });
  }
});

export const updateLabOrderSchema = z.object({
  serviceRequestId:
    z.uuid().optional(),

  patientId:
    z.uuid().optional(),

  encounterId:
    optionalUuid,

  testId:
    optionalUuid,

  status: z.enum(['draft', 'submitted', 'in_progress', 'completed', 'cancelled']).optional(),

  orderedAt:
    optionalDateTime,

  specimenRequired:
    z
      .boolean()
      .optional(),

  instructions:
    z
      .string()
      .trim()
      .max(4000)
      .optional()
      .nullable(),
});

export const searchLabOrdersSchema = z.object({
  serviceRequestId:
    z
      .uuid()
      .optional(),

  patientId:
    z
      .uuid()
      .optional(),

  encounterId:
    z
      .uuid()
      .optional(),

  testId:
    z
      .uuid()
      .optional(),

  status: z.enum(['draft', 'submitted', 'in_progress', 'completed', 'cancelled']).optional(),

  specimenRequired:
    z
      .union([
        z.boolean(),
        z.enum([
          'true',
          'false',
        ]),
      ])
      .transform((value) =>
        typeof value === 'boolean'
          ? value
          : value === 'true'
      )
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

export type CreateLabOrderInput =
  z.infer<
    typeof createLabOrderSchema
  >;

export type UpdateLabOrderInput =
  z.infer<
    typeof updateLabOrderSchema
  >;

export type SearchLabOrdersInput =
  z.infer<
    typeof searchLabOrdersSchema
  >;
