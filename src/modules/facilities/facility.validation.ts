import { z } from 'zod';

const uuidSchema = z.uuid();

const optionalText = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

const emailSchema = z
  .string()
  .trim()
  .email()
  .nullable()
  .optional();

const metadataSchema = z
  .record(
    z.string(),
    z.unknown()
  )
  .default({});

const latitudeSchema = z
  .number()
  .min(-90)
  .max(90)
  .nullable()
  .optional();

const longitudeSchema = z
  .number()
  .min(-180)
  .max(180)
  .nullable()
  .optional();

export const createFacilitySchema =
  z.object({
    code: z
      .string()
      .trim()
      .min(
        1,
        'Facility code is required.'
      )
      .max(100),

    name: z
      .string()
      .trim()
      .min(
        1,
        'Facility name is required.'
      )
      .max(255),

    facilityType: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    phone: optionalText,

    email: emailSchema,

    addressLine1: optionalText,

    addressLine2: optionalText,

    city: optionalText,

    region: optionalText,

    countryCode: z
      .string()
      .trim()
      .length(
        2,
        'Country code must contain exactly 2 characters.'
      )
      .transform((value) =>
        value.toUpperCase()
      )
      .nullable()
      .optional(),

    latitude: latitudeSchema,

    longitude: longitudeSchema,

    active: z
      .boolean()
      .default(true),

    metadata: metadataSchema,
  });

export const updateFacilitySchema =
  z.object({
    code: z
      .string()
      .trim()
      .min(
        1,
        'Facility code cannot be empty.'
      )
      .max(100)
      .optional(),

    name: z
      .string()
      .trim()
      .min(
        1,
        'Facility name cannot be empty.'
      )
      .max(255)
      .optional(),

    facilityType: z
      .string()
      .trim()
      .max(100)
      .nullable()
      .optional(),

    phone: optionalText,

    email: emailSchema,

    addressLine1: optionalText,

    addressLine2: optionalText,

    city: optionalText,

    region: optionalText,

    countryCode: z
      .string()
      .trim()
      .length(
        2,
        'Country code must contain exactly 2 characters.'
      )
      .transform((value) =>
        value.toUpperCase()
      )
      .nullable()
      .optional(),

    latitude: latitudeSchema,

    longitude: longitudeSchema,

    active: z
      .boolean()
      .optional(),

    metadata: z
      .record(
        z.string(),
        z.unknown()
      )
      .optional(),
  });

export const facilitySearchSchema =
  z.object({
    q: z
      .string()
      .trim()
      .max(255)
      .optional(),

    facilityType: z
      .string()
      .trim()
      .max(100)
      .optional(),

    active: z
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

    page: z
      .coerce
      .number()
      .int()
      .min(1)
      .default(1),

    limit: z
      .coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
  });

export { uuidSchema };