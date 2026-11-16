import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const optionalText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const optionalLongText = z
  .string()
  .trim()
  .max(5000)
  .nullable()
  .optional();

export const createEmergencyEventSchema =
  z
    .object({
      encounterId:
        uuidSchema,

      patientId:
        uuidSchema,

      eventType:
        z
          .string()
          .trim()
          .min(1)
          .max(100),

      severity:
        optionalText255,

      startedAt:
        dateTimeSchema
          .optional(),

      endedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      leadStaffId:
        uuidSchema
          .nullable()
          .optional(),

      summary:
        optionalLongText,

      outcome:
        optionalLongText,

      metadata:
        z
          .record(
            z.string(),
            z.unknown()
          )
          .default({}),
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
        path: ['endedAt'],
      }
    );

export const updateEmergencyEventSchema =
  z
    .object({
      encounterId:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      eventType:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      severity:
        optionalText255,

      startedAt:
        dateTimeSchema
          .optional(),

      endedAt:
        dateTimeSchema
          .nullable()
          .optional(),

      leadStaffId:
        uuidSchema
          .nullable()
          .optional(),

      summary:
        optionalLongText,

      outcome:
        optionalLongText,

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
        path: ['endedAt'],
      }
    );

export const emergencyEventSearchSchema =
  z
    .object({
      encounterId:
        uuidSchema
          .optional(),

      patientId:
        uuidSchema
          .optional(),

      eventType:
        z
          .string()
          .trim()
          .max(100)
          .optional(),

      severity:
        z
          .string()
          .trim()
          .max(255)
          .optional(),

      leadStaffId:
        uuidSchema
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
    })
    .refine(
      (data) => {
        if (
          !data.startedFrom ||
          !data.startedTo
        ) {
          return true;
        }

        return (
          data.startedFrom <=
          data.startedTo
        );
      },
      {
        message:
          'startedFrom must be earlier than or equal to startedTo.',
        path: ['startedFrom'],
      }
    );