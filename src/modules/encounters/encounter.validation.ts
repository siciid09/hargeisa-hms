import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const text255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const reasonSchema = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional();

const metadataSchema = z
  .record(
    z.string(),
    z.unknown()
  )
  .default({});

export const encounterStatuses = [
  'planned',
  'in_progress',
  'completed',
  'cancelled',
] as const;

export const encounterStatusSchema =
  z.enum(
    encounterStatuses
  );

export const createEncounterSchema = z
  .object({
    facilityId:
      uuidSchema,

    patientId:
      uuidSchema,

    appointmentId:
      uuidSchema
        .nullable()
        .optional(),

    encounterNumber:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    encounterType:
      z
        .string()
        .trim()
        .min(1)
        .max(100),

    serviceType:
      text255,

    departmentId:
      uuidSchema
        .nullable()
        .optional(),

    locationId:
      uuidSchema
        .nullable()
        .optional(),

    attendingStaffId:
      uuidSchema
        .nullable()
        .optional(),

    status:
      encounterStatusSchema
        .default('planned'),

    priority:
      text255,

    reasonForVisit:
      reasonSchema,

    startedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    endedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    dischargeDisposition:
      text255,

    createdBy:
      uuidSchema
        .nullable()
        .optional(),

    metadata:
      metadataSchema,
  })
  .refine(
    (data) => {
      if (
        data.startedAt == null ||
        data.endedAt == null
      ) {
        return true;
      }

      return (
        data.startedAt <=
        data.endedAt
      );
    },
    {
      message:
        'startedAt must be earlier than or equal to endedAt.',
      path: ['startedAt'],
    }
  )
  .refine(
    (data) => {
      if (
        data.status === 'planned'
      ) {
        return (
          data.startedAt == null &&
          data.endedAt == null
        );
      }

      if (
        data.status === 'in_progress'
      ) {
        return (
          data.endedAt == null
        );
      }

      if (
        data.status === 'completed'
      ) {
        return (
          data.startedAt != null &&
          data.endedAt != null
        );
      }

      return true;
    },
    {
      message:
        'Encounter status and timestamps are inconsistent.',
      path: ['status'],
    }
  );

export const updateEncounterSchema = z
  .object({
    facilityId:
      uuidSchema
        .optional(),

    patientId:
      uuidSchema
        .optional(),

    appointmentId:
      uuidSchema
        .nullable()
        .optional(),

    encounterNumber:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    encounterType:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    serviceType:
      text255,

    departmentId:
      uuidSchema
        .nullable()
        .optional(),

    locationId:
      uuidSchema
        .nullable()
        .optional(),

    attendingStaffId:
      uuidSchema
        .nullable()
        .optional(),

    status:
      encounterStatusSchema
        .optional(),

    priority:
      text255,

    reasonForVisit:
      reasonSchema,

    startedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    endedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    dischargeDisposition:
      text255,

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
        data.startedAt == null ||
        data.endedAt == null
      ) {
        return true;
      }

      return (
        data.startedAt <=
        data.endedAt
      );
    },
    {
      message:
        'startedAt must be earlier than or equal to endedAt.',
      path: ['startedAt'],
    }
  );

export const encounterSearchSchema =
  z.object({
    facilityId:
      uuidSchema
        .optional(),

    patientId:
      uuidSchema
        .optional(),

    appointmentId:
      uuidSchema
        .optional(),

    departmentId:
      uuidSchema
        .optional(),

    locationId:
      uuidSchema
        .optional(),

    attendingStaffId:
      uuidSchema
        .optional(),

    encounterNumber:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    encounterType:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    serviceType:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    status:
      encounterStatusSchema
        .optional(),

    priority:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    startedFrom:
      dateTimeSchema
        .optional(),

    startedTo:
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
  });