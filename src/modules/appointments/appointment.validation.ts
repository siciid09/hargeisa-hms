import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Date must be a real calendar date.');

const optionalText = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const metadataSchema = z
  .record(
    z.string(),
    z.unknown()
  )
  .default({});

export const createAppointmentSchema =
  z
    .object({
      facilityId:
        uuidSchema,

      patientId:
        uuidSchema,

      departmentId:
        uuidSchema,

      providerStaffId:
        uuidSchema,

      locationId:
        uuidSchema
          .nullable()
          .optional(),

      appointmentType:
        optionalText,

      serviceCode:
        optionalText,

      reason:
        z
          .string()
          .trim()
          .max(2000)
          .nullable()
          .optional(),

      priority:
        optionalText,

      scheduledStart:
        dateTimeSchema,

      scheduledEnd:
        dateTimeSchema,

      scheduledDate:
        dateOnlySchema,

      metadata:
        metadataSchema,
    })
    .refine(
      (data) => {
        if (
          data.scheduledEnd == null
        ) {
          return true;
        }

        return (
          data.scheduledStart <
          data.scheduledEnd
        );
      },
      {
        message:
          'scheduledStart must be earlier than scheduledEnd.',
        path: [
          'scheduledStart',
        ],
      }
    );

export const updateAppointmentSchema =
  z
    .object({
      // Reason for a reschedule or cancellation (required for both; backlog 2026-11-22c item 5).
      changeReason: z.string().trim().max(1000).optional(),

      facilityId:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      departmentId:
        uuidSchema
          .nullable()
          .optional(),

      providerStaffId:
        uuidSchema
          .nullable()
          .optional(),

      locationId:
        uuidSchema
          .nullable()
          .optional(),

      appointmentType:
        optionalText,

      serviceCode:
        optionalText,

      reason:
        z
          .string()
          .trim()
          .max(2000)
          .nullable()
          .optional(),

      status:
        z.enum(['booked', 'confirmed', 'completed', 'no_show', 'cancelled']).optional(),

      priority:
        optionalText,

      scheduledStart:
        dateTimeSchema
          .optional(),

      scheduledEnd:
        dateTimeSchema
          .nullable()
          .optional(),

      scheduledDate:
        dateOnlySchema.optional(),

      cancellationReason:
        z
          .string()
          .trim()
          .max(2000)
          .nullable()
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
          data.scheduledStart == null ||
          data.scheduledEnd == null
        ) {
          return true;
        }

        return (
          data.scheduledStart <
          data.scheduledEnd
        );
      },
      {
        message:
          'scheduledStart must be earlier than scheduledEnd.',
        path: [
          'scheduledStart',
        ],
      }
    )
    .refine((data) => {
      const rescheduling = data.facilityId !== undefined
        || data.departmentId !== undefined
        || data.providerStaffId !== undefined
        || data.scheduledStart !== undefined
        || data.scheduledEnd !== undefined;
      return !rescheduling || Boolean(
        data.facilityId && data.departmentId && data.providerStaffId
        && data.scheduledStart && data.scheduledEnd && data.scheduledDate
        && data.locationId !== undefined
      );
    }, {
      message: 'Rescheduling requires a provider, department, facility, date, and available time slot.',
      path: ['scheduledStart'],
    });

export const appointmentSearchSchema =
  z.object({
    facilityId:
      uuidSchema
        .optional(),

    patientId:
      uuidSchema
        .optional(),

    departmentId:
      uuidSchema
        .optional(),

    providerStaffId:
      uuidSchema
        .optional(),

    locationId:
      uuidSchema
        .optional(),

    appointmentType:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    serviceCode:
      z
        .string()
        .trim()
        .max(255)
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

    scheduledFrom:
      dateTimeSchema
        .optional(),

    scheduledTo:
      dateTimeSchema
        .optional(),

    q:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    scheduledOrder: z.enum(['asc', 'desc']).default('asc'),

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

export const appointmentAvailabilitySchema = z.object({
  providerStaffId: uuidSchema,
  facilityId: uuidSchema,
  departmentId: uuidSchema,
  date: dateOnlySchema,
  excludeAppointmentId: uuidSchema.optional(),
});
