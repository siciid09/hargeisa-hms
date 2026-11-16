import { z } from 'zod';

const uuidSchema = z.uuid();

const nullableText255 = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional();

export const createRoomSchema = z.object({
  wardId:
    uuidSchema,

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  roomNumber:
    z
      .string()
      .trim()
      .min(1)
      .max(100),

  roomType:
    nullableText255,

  active:
    z
      .boolean()
      .optional()
      .default(true),
});

export const updateRoomSchema = z.object({
  wardId:
    uuidSchema
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  roomNumber:
    z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional(),

  roomType:
    nullableText255,

  active:
    z
      .boolean()
      .optional(),
});

export const roomSearchSchema = z.object({
  wardId:
    uuidSchema
      .optional(),

  locationId:
    uuidSchema
      .optional(),

  roomNumber:
    z
      .string()
      .trim()
      .max(100)
      .optional(),

  roomType:
    z
      .string()
      .trim()
      .max(255)
      .optional(),

  active:
    z.coerce
      .boolean()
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