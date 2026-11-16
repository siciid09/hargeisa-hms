import { z } from 'zod';

const uuidSchema = z.uuid();

const dateTimeSchema = z
  .string()
  .datetime({
    offset: true,
  });

const statusSchema = z
  .string()
  .trim()
  .max(100)
  .nullable()
  .optional();

export const createEncounterLocationSchema =
  z
    .object({
      encounterId:
        uuidSchema,

      locationId:
        uuidSchema,

      status:
        statusSchema,

      startsAt:
        dateTimeSchema
          .optional(),

      endsAt:
        dateTimeSchema
          .nullable()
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

export const updateEncounterLocationSchema =
  z
    .object({
      locationId:
        uuidSchema
          .optional(),

      status:
        statusSchema,

      startsAt:
        dateTimeSchema
          .optional(),

      endsAt:
        dateTimeSchema
          .nullable()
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

export const encounterLocationSearchSchema =
  z.object({
    encounterId:
      uuidSchema
        .optional(),

    locationId:
      uuidSchema
        .optional(),

    status:
      z
        .string()
        .trim()
        .max(100)
        .optional(),

    startsFrom:
      dateTimeSchema
        .optional(),

    startsTo:
      dateTimeSchema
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
        data.startsFrom == null ||
        data.startsTo == null
      ) {
        return true;
      }

      return (
        data.startsFrom <=
        data.startsTo
      );
    },
    {
      message:
        'startsFrom must be earlier than or equal to startsTo.',
      path: [
        'startsFrom',
      ],
    }
  );