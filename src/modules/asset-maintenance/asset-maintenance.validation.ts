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

const maintenanceStatusSchema =
  z.enum([
    'scheduled',
    'in_progress',
    'completed',
    'cancelled',
  ]);

export const createAssetMaintenanceSchema =
  z
    .object({
      assetId:
        z.uuid(),

      maintenanceType:
        requiredText(100),

      status:
        maintenanceStatusSchema
          .optional(),

      scheduledAt:
        optionalDateTime,

      startedAt:
        optionalDateTime,

      completedAt:
        optionalDateTime,

      performedByStaffId:
        optionalUuid,

      vendorName:
        optionalText(250),

      cost:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      findings:
        optionalText(5000),

      workPerformed:
        optionalText(5000),

      nextDueAt:
        optionalDateTime,
    })
    .superRefine(
      (data, ctx) => {
        if (
          data.startedAt &&
          data.scheduledAt &&
          new Date(
            data.startedAt
          ).getTime() <
            new Date(
              data.scheduledAt
            ).getTime()
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'startedAt',
            ],
            message:
              'startedAt must not be earlier than scheduledAt.',
          });
        }

        if (
          data.completedAt &&
          data.startedAt &&
          new Date(
            data.completedAt
          ).getTime() <
            new Date(
              data.startedAt
            ).getTime()
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'completedAt',
            ],
            message:
              'completedAt must not be earlier than startedAt.',
          });
        }

        if (
          data.nextDueAt &&
          data.completedAt &&
          new Date(
            data.nextDueAt
          ).getTime() <=
            new Date(
              data.completedAt
            ).getTime()
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'nextDueAt',
            ],
            message:
              'nextDueAt must be later than completedAt.',
          });
        }

        if (
          data.status ===
            'completed' &&
          !data.completedAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'completedAt',
            ],
            message:
              'completedAt is required when status is completed.',
          });
        }

        if (
          data.status ===
            'in_progress' &&
          !data.startedAt
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [
              'startedAt',
            ],
            message:
              'startedAt is required when status is in_progress.',
          });
        }
      }
    );

export const updateAssetMaintenanceSchema =
  z
    .object({
      assetId:
        z.uuid().optional(),

      maintenanceType:
        requiredText(100)
          .optional(),

      status:
        maintenanceStatusSchema
          .optional(),

      scheduledAt:
        optionalDateTime,

      startedAt:
        optionalDateTime,

      completedAt:
        optionalDateTime,

      performedByStaffId:
        optionalUuid,

      vendorName:
        optionalText(250),

      cost:
        z
          .number()
          .nonnegative()
          .optional()
          .nullable(),

      findings:
        optionalText(5000),

      workPerformed:
        optionalText(5000),

      nextDueAt:
        optionalDateTime,
    })
    .refine(
      (value) =>
        Object.keys(value).length >
        0,
      {
        message:
          'At least one field must be provided for update.',
      }
    );

export const searchAssetMaintenanceSchema =
  z.object({
    assetId:
      z.uuid().optional(),

    maintenanceType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(50)
        .optional(),

    performedByStaffId:
      z.uuid().optional(),

    vendorName:
      z
        .string()
        .trim()
        .max(250)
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

export type CreateAssetMaintenanceInput =
  z.infer<
    typeof createAssetMaintenanceSchema
  >;

export type UpdateAssetMaintenanceInput =
  z.infer<
    typeof updateAssetMaintenanceSchema
  >;

export type SearchAssetMaintenanceInput =
  z.infer<
    typeof searchAssetMaintenanceSchema
  >;