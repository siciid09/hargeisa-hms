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
  .datetime({ offset: true })
  .optional()
  .nullable();

const metadataSchema = z.record(
  z.string(),
  z.unknown()
);

export const createBloodRequestSchema =
  z.object({
    patientId:
      z.uuid(),

    encounterId:
      optionalUuid,

    requestedByStaffId:
      optionalUuid,

    requestedAt:
      z
        .string()
        .datetime({ offset: true })
        .optional(),

    componentType:
      requiredText(100),

    bloodGroup:
      optionalText(20),

    rhesusFactor:
      optionalText(20),

    quantityUnits:
      z
        .number()
        .int()
        .positive()
        .optional(),

    priority:
      optionalText(50),

    reason:
      optionalText(2000),

    status:
      requiredText(50).optional(),

    approvedByStaffId:
      optionalUuid,

    approvedAt:
      optionalDateTime,

    metadata:
      metadataSchema.optional(),
  });

export const updateBloodRequestSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      requestedByStaffId:
        optionalUuid,

      requestedAt:
        z
          .string()
          .datetime({ offset: true })
          .optional(),

      componentType:
        requiredText(100).optional(),

      bloodGroup:
        optionalText(20),

      rhesusFactor:
        optionalText(20),

      quantityUnits:
        z
          .number()
          .int()
          .positive()
          .optional(),

      priority:
        optionalText(50),

      reason:
        optionalText(2000),

      status:
        requiredText(50).optional(),

      approvedByStaffId:
        optionalUuid,

      approvedAt:
        optionalDateTime,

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
    );

export const searchBloodRequestsSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    requestedByStaffId:
      z.uuid().optional(),

    componentType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    bloodGroup:
      z
        .string()
        .trim()
        .max(20)
        .optional(),

    rhesusFactor:
      z
        .string()
        .trim()
        .max(20)
        .optional(),

    priority:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    approvedByStaffId:
      z.uuid().optional(),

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

export type CreateBloodRequestInput =
  z.infer<
    typeof createBloodRequestSchema
  >;

export type UpdateBloodRequestInput =
  z.infer<
    typeof updateBloodRequestSchema
  >;

export type SearchBloodRequestsInput =
  z.infer<
    typeof searchBloodRequestsSchema
  >;