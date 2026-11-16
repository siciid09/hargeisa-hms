import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

export const createEncounterParticipantSchema =
  z
    .object({
      encounterId:
        uuidSchema,

      staffId:
        uuidSchema,

      participantRole:
        z
          .string()
          .trim()
          .min(1)
          .max(100),

      startsAt:
        dateTimeSchema
          .nullable()
          .optional(),

      endsAt:
        dateTimeSchema
          .nullable()
          .optional(),

      isPrimary:
        z
          .boolean()
          .default(false),
    })
    .refine(
      (data) => {
        if (
          data.startsAt == null ||
          data.endsAt == null
        ) {
          return true;
        }

        return (
          data.startsAt <=
          data.endsAt
        );
      },
      {
        message:
          'startsAt must be earlier than or equal to endsAt.',
        path: [
          'startsAt',
        ],
      }
    );

export const updateEncounterParticipantSchema =
  z
    .object({
      staffId:
        uuidSchema.optional(),

      participantRole:
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional(),

      startsAt:
        dateTimeSchema
          .nullable()
          .optional(),

      endsAt:
        dateTimeSchema
          .nullable()
          .optional(),

      isPrimary:
        z
          .boolean()
          .optional(),
    })
    .refine(
      (data) => {
        if (
          data.startsAt == null ||
          data.endsAt == null
        ) {
          return true;
        }

        return (
          data.startsAt <=
          data.endsAt
        );
      },
      {
        message:
          'startsAt must be earlier than or equal to endsAt.',
        path: [
          'startsAt',
        ],
      }
    );

export const encounterParticipantSearchSchema =
  z.object({
    encounterId:
      uuidSchema.optional(),

    staffId:
      uuidSchema.optional(),

    participantRole:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    isPrimary:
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