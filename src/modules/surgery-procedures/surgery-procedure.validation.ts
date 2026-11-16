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

export const createSurgeryProcedureSchema =
  z
    .object({
      patientId:
        z.uuid(),

      encounterId:
        optionalUuid,

      serviceRequestId:
        optionalUuid,

      codeSystem:
        optionalText(100),

      code:
        optionalText(100),

      name:
        requiredText(500),

      status:
        requiredText(50)
          .optional(),

      performedStart:
        optionalDateTime,

      performedEnd:
        optionalDateTime,

      performerStaffId:
        optionalUuid,

      locationId:
        optionalUuid,

      reason:
        optionalText(5000),

      outcome:
        optionalText(5000),

      complications:
        optionalText(5000),

      note:
        optionalText(10000),

      metadata:
        metadataSchema.optional(),
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.performedStart &&
          data.performedEnd
        ) {
          const start =
            new Date(
              data.performedStart
            ).getTime();

          const end =
            new Date(
              data.performedEnd
            ).getTime();

          if (end < start) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'performedEnd',
              ],
              message:
                'performedEnd must not be earlier than performedStart.',
            });
          }
        }

        if (
          data.status ===
            'completed' &&
          !data.performedEnd
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'performedEnd',
            ],
            message:
              'performedEnd is required when status is completed.',
          });
        }
      }
    );

export const updateSurgeryProcedureSchema =
  z
    .object({
      patientId:
        z.uuid().optional(),

      encounterId:
        optionalUuid,

      serviceRequestId:
        optionalUuid,

      codeSystem:
        optionalText(100),

      code:
        optionalText(100),

      name:
        requiredText(500)
          .optional(),

      status:
        requiredText(50)
          .optional(),

      performedStart:
        optionalDateTime,

      performedEnd:
        optionalDateTime,

      performerStaffId:
        optionalUuid,

      locationId:
        optionalUuid,

      reason:
        optionalText(5000),

      outcome:
        optionalText(5000),

      complications:
        optionalText(5000),

      note:
        optionalText(10000),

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
          data.performedStart &&
          data.performedEnd
        ) {
          const start =
            new Date(
              data.performedStart
            ).getTime();

          const end =
            new Date(
              data.performedEnd
            ).getTime();

          if (end < start) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'performedEnd',
              ],
              message:
                'performedEnd must not be earlier than performedStart.',
            });
          }
        }
      }
    );

export const searchSurgeryProceduresSchema =
  z.object({
    patientId:
      z.uuid().optional(),

    encounterId:
      z.uuid().optional(),

    serviceRequestId:
      z.uuid().optional(),

    code:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    name:
      z
        .string()
        .trim()
        .max(500)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    performerStaffId:
      z.uuid().optional(),

    locationId:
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

export type CreateSurgeryProcedureInput =
  z.infer<
    typeof createSurgeryProcedureSchema
  >;

export type UpdateSurgeryProcedureInput =
  z.infer<
    typeof updateSurgeryProcedureSchema
  >;

export type SearchSurgeryProceduresInput =
  z.infer<
    typeof searchSurgeryProceduresSchema
  >;