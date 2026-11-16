import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const optionalTextSchema = z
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

export const createQueueEntrySchema =
  z.object({
    queueId:
      uuidSchema,

    patientId:
      uuidSchema,

    appointmentId:
      uuidSchema
        .nullable()
        .optional(),

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    ticketNumber:
      optionalTextSchema,

    priority:
      optionalTextSchema,

    status:
      z.string()
        .trim()
        .min(1)
        .max(50)
        .default('waiting'),

    joinedAt:
      dateTimeSchema
        .optional(),

    calledAt:
      dateTimeSchema
        .nullable()
        .optional(),

    serviceStartedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    completedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    metadata:
      metadataSchema,
  });

export const updateQueueEntrySchema =
  z.object({
    queueId:
      uuidSchema
        .optional(),

    patientId:
      uuidSchema
        .optional(),

    appointmentId:
      uuidSchema
        .nullable()
        .optional(),

    encounterId:
      uuidSchema
        .nullable()
        .optional(),

    ticketNumber:
      optionalTextSchema,

    priority:
      optionalTextSchema,

    status:
      z.string()
        .trim()
        .min(1)
        .max(50)
        .optional(),

    joinedAt:
      dateTimeSchema
        .optional(),

    calledAt:
      dateTimeSchema
        .nullable()
        .optional(),

    serviceStartedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    completedAt:
      dateTimeSchema
        .nullable()
        .optional(),

    metadata:
      z
        .record(
          z.string(),
          z.unknown()
        )
        .optional(),
  });

export const queueEntrySearchSchema =
  z.object({
    queueId:
      uuidSchema
        .optional(),

    patientId:
      uuidSchema
        .optional(),

    appointmentId:
      uuidSchema
        .optional(),

    encounterId:
      uuidSchema
        .optional(),

    status:
      z.string()
        .trim()
        .max(50)
        .optional(),

    priority:
      z.string()
        .trim()
        .max(50)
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