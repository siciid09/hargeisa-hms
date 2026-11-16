/**
 * src/modules/organizations/organization.validation.ts
 */

import { z } from 'zod';

/**
 * ============================================================
 * SHARED FIELD SCHEMAS
 * ============================================================
 */

const uuidSchema =
  z.uuid();

const metadataSchema =
  z
    .record(
      z.string(),
      z.unknown()
    )
    .default({});

const emailSchema =
  z
    .string()
    .trim()
    .email()
    .nullable()
    .optional();

const optionalText =
  z
    .string()
    .trim()
    .max(255)
    .nullable()
    .optional();

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export const createOrganizationSchema =
  z.object({
    parentOrganizationId:
      uuidSchema
        .nullable()
        .optional(),

    name:
      z
        .string()
        .trim()
        .min(
          1,
          'Organization name is required.'
        )
        .max(255),

    legalName:
      optionalText,

    organizationType:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .default('hospital'),

    registrationNumber:
      optionalText,

    taxNumber:
      optionalText,

    phone:
      optionalText,

    email:
      emailSchema,

    website:
      z
        .string()
        .trim()
        .url()
        .max(500)
        .nullable()
        .optional(),

    timezone:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .default('Africa/Mogadishu'),

    defaultCurrency:
      z
        .string()
        .trim()
        .length(
          3,
          'Default currency must be a 3-character ISO-style code.'
        )
        .transform(
          (value) =>
            value.toUpperCase()
        ),

    active:
      z
        .boolean()
        .default(true),

    metadata:
      metadataSchema,
  });

/**
 * ============================================================
 * UPDATE
 * ============================================================
 *
 * We define the update schema explicitly instead of using
 * .partial() so this remains safe if refinements are added later.
 */

export const updateOrganizationSchema =
  z.object({
    name:
      z
        .string()
        .trim()
        .min(
          1,
          'Organization name cannot be empty.'
        )
        .max(255)
        .optional(),

    legalName:
      optionalText,

    registrationNumber:
      optionalText,

    taxNumber:
      optionalText,

    phone:
      optionalText,

    email:
      emailSchema,

    website:
      z
        .string()
        .trim()
        .url()
        .refine((value) => /^https?:\/\//i.test(value), 'Website must use HTTP or HTTPS.')
        .max(500)
        .nullable()
        .optional(),

    timezone:
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    defaultCurrency:
      z
        .string()
        .trim()
        .length(
          3,
          'Default currency must be a 3-character ISO-style code.'
        )
        .transform(
          (value) =>
            value.toUpperCase()
        )
        .optional(),

  }).strict();

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export const organizationSearchSchema =
  z.object({
    q:
      z
        .string()
        .trim()
        .max(255)
        .optional(),

    organizationType:
      z
        .string()
        .trim()
        .max(100)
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
