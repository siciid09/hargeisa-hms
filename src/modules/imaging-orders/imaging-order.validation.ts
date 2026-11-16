import { z } from 'zod';

const optionalUuid = z
  .uuid()
  .optional()
  .nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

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

export const createImagingOrderSchema = z.object({
  serviceRequestId: z.uuid(),

  patientId: z.uuid(),

  encounterId: optionalUuid,

  modality: optionalText(100),

  bodySite: optionalText(200),

  status: requiredText(50).optional(),

  scheduledAt: optionalDateTime,

  performedAt: optionalDateTime,
});

export const updateImagingOrderSchema = z
  .object({
    serviceRequestId: z
      .uuid()
      .optional(),

    patientId: z
      .uuid()
      .optional(),

    encounterId: optionalUuid,

    modality: optionalText(100),

    bodySite: optionalText(200),

    status: requiredText(50).optional(),

    scheduledAt: optionalDateTime,

    performedAt: optionalDateTime,
  })
  .refine(
    (value) =>
      Object.keys(value).length > 0,
    {
      message:
        'At least one field must be provided for update.',
    }
  );

export const searchImagingOrdersSchema =
  z.object({
    serviceRequestId: z
      .uuid()
      .optional(),

    patientId: z
      .uuid()
      .optional(),

    encounterId: z
      .uuid()
      .optional(),

    modality: z
      .string()
      .trim()
      .max(100)
      .optional(),

    status: z
      .string()
      .trim()
      .max(50)
      .optional(),

    scheduledFrom: z
      .string()
      .datetime({ offset: true })
      .optional(),

    scheduledTo: z
      .string()
      .datetime({ offset: true })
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
  })
  .refine(
    (value) =>
      !value.scheduledFrom ||
      !value.scheduledTo ||
      new Date(
        value.scheduledFrom
      ).getTime() <=
        new Date(
          value.scheduledTo
        ).getTime(),
    {
      path: ['scheduledTo'],
      message:
        'scheduledTo must be greater than or equal to scheduledFrom.',
    }
  );

export type CreateImagingOrderInput =
  z.infer<
    typeof createImagingOrderSchema
  >;

export type UpdateImagingOrderInput =
  z.infer<
    typeof updateImagingOrderSchema
  >;

export type SearchImagingOrdersInput =
  z.infer<
    typeof searchImagingOrdersSchema
  >;