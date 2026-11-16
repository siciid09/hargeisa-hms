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

export const createSurgeryCaseSchema =
  z
    .object({
      facilityId:
        z.uuid(),

      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      requestNumber:
        requiredText(100),

      category:
        optionalText(100),

      serviceCode:
        optionalText(100),

      serviceName:
        requiredText(300),

      status:
        requiredText(50)
          .optional(),

      intent:
        requiredText(50)
          .optional(),

      priority:
        optionalText(50),

      requestedByStaffId:
        optionalUuid,

      requestedDepartmentId:
        optionalUuid,

      performerDepartmentId:
        optionalUuid,

      performerStaffId:
        optionalUuid,

      requestedAt:
        z
          .string()
          .datetime({
            offset: true,
          })
          .optional(),

      scheduledAt:
        optionalDateTime,

      reason:
        optionalText(4000),

      clinicalInformation:
        optionalText(8000),

      instructions:
        optionalText(8000),

      completedAt:
        optionalDateTime,

      cancelledAt:
        optionalDateTime,

      cancellationReason:
        optionalText(4000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.completedAt &&
          data.cancelledAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'cancelledAt',
            ],
            message:
              'A surgery case cannot be both completed and cancelled.',
          });
        }

        if (
          data.cancelledAt &&
          !data.cancellationReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'cancellationReason',
            ],
            message:
              'cancellationReason is required when cancelledAt is provided.',
          });
        }
      }
    );

export const updateSurgeryCaseSchema =
  z
    .object({
      facilityId:
        z.uuid().optional(),

      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      requestNumber:
        requiredText(100)
          .optional(),

      category:
        optionalText(100),

      serviceCode:
        optionalText(100),

      serviceName:
        requiredText(300)
          .optional(),

      status:
        requiredText(50)
          .optional(),

      intent:
        requiredText(50)
          .optional(),

      priority:
        optionalText(50),

      requestedByStaffId:
        optionalUuid,

      requestedDepartmentId:
        optionalUuid,

      performerDepartmentId:
        optionalUuid,

      performerStaffId:
        optionalUuid,

      requestedAt:
        z
          .string()
          .datetime({
            offset: true,
          })
          .optional(),

      scheduledAt:
        optionalDateTime,

      reason:
        optionalText(4000),

      clinicalInformation:
        optionalText(8000),

      instructions:
        optionalText(8000),

      completedAt:
        optionalDateTime,

      cancelledAt:
        optionalDateTime,

      cancellationReason:
        optionalText(4000),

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
    )
    .superRefine(
      (data, ctx) => {
        if (
          data.completedAt &&
          data.cancelledAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'cancelledAt',
            ],
            message:
              'A surgery case cannot be both completed and cancelled.',
          });
        }

        if (
          data.cancelledAt &&
          !data.cancellationReason
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'cancellationReason',
            ],
            message:
              'cancellationReason is required when cancelledAt is provided.',
          });
        }
      }
    );

export const searchSurgeryCasesSchema =
  z.object({
    facilityId:
      z.uuid().optional(),

    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    requestNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    serviceCode:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    serviceName:
      z
        .string()
        .trim()
        .max(300)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    priority:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    requestedByStaffId:
      z.uuid().optional(),

    performerStaffId:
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

export type CreateSurgeryCaseInput =
  z.infer<
    typeof createSurgeryCaseSchema
  >;

export type UpdateSurgeryCaseInput =
  z.infer<
    typeof updateSurgeryCaseSchema
  >;

export type SearchSurgeryCasesInput =
  z.infer<
    typeof searchSurgeryCasesSchema
  >;