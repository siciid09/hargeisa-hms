import { z } from 'zod';

const uuidSchema = z.uuid();

const timeSchema = z
  .string()
  .regex(
    /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/,
    'Time must use HH:MM or HH:MM:SS format.'
  );

const dateSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}$/,
    'Date must use YYYY-MM-DD format.'
  );

const metadataSchema = z
  .record(
    z.string(),
    z.unknown()
  )
  .default({});

export const createProviderScheduleSchema =
  z
    .object({
      staffId:
        uuidSchema,

      departmentId:
        uuidSchema
          .nullable()
          .optional(),

      locationId:
        uuidSchema
          .nullable()
          .optional(),

      weekday:
        z
          .number()
          .int()
          .min(0)
          .max(6)
          .nullable()
          .optional(),

      startsTime:
        timeSchema
          .nullable()
          .optional(),

      endsTime:
        timeSchema
          .nullable()
          .optional(),

      effectiveFrom:
        dateSchema
          .nullable()
          .optional(),

      effectiveTo:
        dateSchema
          .nullable()
          .optional(),

      slotMinutes:
        z
          .number()
          .int()
          .positive()
          .nullable()
          .optional(),

      active:
        z
          .boolean()
          .default(true),

      metadata:
        metadataSchema,
    })
    .refine(
      (data) => {
        if (
          data.startsTime == null ||
          data.endsTime == null
        ) {
          return true;
        }

        return (
          data.startsTime <
          data.endsTime
        );
      },
      {
        message:
          'startsTime must be earlier than endsTime.',
        path: [
          'startsTime',
        ],
      }
    )
    .refine(
      (data) => {
        if (
          data.effectiveFrom == null ||
          data.effectiveTo == null
        ) {
          return true;
        }

        return (
          data.effectiveFrom <=
          data.effectiveTo
        );
      },
      {
        message:
          'effectiveFrom must be on or before effectiveTo.',
        path: [
          'effectiveFrom',
        ],
      }
    );

export const updateProviderScheduleSchema =
  z
    .object({
      departmentId:
        uuidSchema
          .nullable()
          .optional(),

      locationId:
        uuidSchema
          .nullable()
          .optional(),

      weekday:
        z
          .number()
          .int()
          .min(0)
          .max(6)
          .nullable()
          .optional(),

      startsTime:
        timeSchema
          .nullable()
          .optional(),

      endsTime:
        timeSchema
          .nullable()
          .optional(),

      effectiveFrom:
        dateSchema
          .nullable()
          .optional(),

      effectiveTo:
        dateSchema
          .nullable()
          .optional(),

      slotMinutes:
        z
          .number()
          .int()
          .positive()
          .nullable()
          .optional(),

      active:
        z
          .boolean()
          .optional(),

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .optional(),
    })
    .refine(
      (data) => {
        if (
          data.startsTime == null ||
          data.endsTime == null
        ) {
          return true;
        }

        return (
          data.startsTime <
          data.endsTime
        );
      },
      {
        message:
          'startsTime must be earlier than endsTime.',
        path: [
          'startsTime',
        ],
      }
    )
    .refine(
      (data) => {
        if (
          data.effectiveFrom == null ||
          data.effectiveTo == null
        ) {
          return true;
        }

        return (
          data.effectiveFrom <=
          data.effectiveTo
        );
      },
      {
        message:
          'effectiveFrom must be on or before effectiveTo.',
        path: [
          'effectiveFrom',
        ],
      }
    );

export const providerScheduleSearchSchema =
  z.object({
    staffId:
      uuidSchema.optional(),

    departmentId:
      uuidSchema.optional(),

    locationId:
      uuidSchema.optional(),

    weekday:
      z
        .coerce
        .number()
        .int()
        .min(0)
        .max(6)
        .optional(),

    active:
      z
        .union([
          z.boolean(),
          z
            .enum([
              'true',
              'false',
            ])
            .transform(
              (value) =>
                value === 'true'
            ),
        ])
        .optional(),

    effectiveFrom:
      dateSchema.optional(),

    effectiveTo:
      dateSchema.optional(),

    page:
      z
        .coerce
        .number()
        .int()
        .min(1)
        .default(1),

    limit:
      z
        .coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(20),
  });