import { z } from 'zod';
import { QUEUE_SERVICE_POINTS } from '@/modules/queue-entries/queue-entry.workflow';

const uuidSchema = z.uuid();

export const createQueueSchema = z.object({
  facilityId: uuidSchema,

  departmentId:
    uuidSchema
      .nullable()
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  name:
    z.string()
      .trim()
      .min(1)
      .max(255),

  active:
    z.boolean().default(true),

  servicePoint:
    z.enum(QUEUE_SERVICE_POINTS).nullable().optional(),
});

export const updateQueueSchema = z.object({
  facilityId:
    uuidSchema.optional(),

  departmentId:
    uuidSchema
      .nullable()
      .optional(),

  locationId:
    uuidSchema
      .nullable()
      .optional(),

  name:
    z.string()
      .trim()
      .min(1)
      .max(255)
      .optional(),

  active:
    z.boolean().optional(),

  servicePoint:
    z.enum(QUEUE_SERVICE_POINTS).nullable().optional(),
});

export const queueSearchSchema = z.object({
  facilityId:
    uuidSchema.optional(),

  departmentId:
    uuidSchema.optional(),

  locationId:
    uuidSchema.optional(),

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

  servicePoint:
    z.enum(QUEUE_SERVICE_POINTS).optional(),

  q:
    z.string()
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