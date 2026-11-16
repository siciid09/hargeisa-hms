import { z } from 'zod';

const optionalUuid = z.uuid().optional().nullable();

const optionalDateTime = z
  .string()
  .datetime({ offset: true })
  .optional()
  .nullable();

const requiredText = (max: number) =>
  z.string().trim().min(1).max(max);

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable();

export const createClinicalHandoverSchema = z
  .object({
    patientId: z.uuid(),

    encounterId: optionalUuid,

    departmentId: optionalUuid,

    fromStaffId: optionalUuid,

    toStaffId: optionalUuid,

    handoverType: requiredText(100),

    handedOverAt: z
      .string()
      .datetime({ offset: true })
      .optional(),

    situation: optionalText(4000),

    background: optionalText(4000),

    assessment: optionalText(4000),

    recommendation: optionalText(4000),

    pendingItems: optionalText(4000),

    acknowledgedAt: optionalDateTime,

    metadata: z
      .record(z.string(), z.unknown())
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.acknowledgedAt &&
      data.handedOverAt &&
      new Date(data.acknowledgedAt).getTime() <
        new Date(data.handedOverAt).getTime()
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['acknowledgedAt'],
        message:
          'acknowledgedAt cannot be earlier than handedOverAt.',
      });
    }

    if (
      data.fromStaffId &&
      data.toStaffId &&
      data.fromStaffId === data.toStaffId
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['toStaffId'],
        message:
          'The handover sender and receiver cannot be the same staff member.',
      });
    }
  });

export const updateClinicalHandoverSchema = z
  .object({
    patientId: z.uuid().optional(),

    encounterId: optionalUuid,

    departmentId: optionalUuid,

    fromStaffId: optionalUuid,

    toStaffId: optionalUuid,

    handoverType: requiredText(100).optional(),

    handedOverAt: z
      .string()
      .datetime({ offset: true })
      .optional(),

    situation: optionalText(4000),

    background: optionalText(4000),

    assessment: optionalText(4000),

    recommendation: optionalText(4000),

    pendingItems: optionalText(4000),

    acknowledgedAt: optionalDateTime,

    metadata: z
      .record(z.string(), z.unknown())
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.fromStaffId &&
      data.toStaffId &&
      data.fromStaffId === data.toStaffId
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['toStaffId'],
        message:
          'The handover sender and receiver cannot be the same staff member.',
      });
    }
  });

export const searchClinicalHandoversSchema = z.object({
  patientId: z.uuid().optional(),

  encounterId: z.uuid().optional(),

  departmentId: z.uuid().optional(),

  fromStaffId: z.uuid().optional(),

  toStaffId: z.uuid().optional(),

  handoverType: z
    .string()
    .trim()
    .max(100)
    .optional(),

  acknowledged: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((value) => {
      if (typeof value === 'boolean') {
        return value;
      }

      return value === 'true';
    })
    .optional(),

  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50),

  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0),
});

export type CreateClinicalHandoverInput = z.infer<
  typeof createClinicalHandoverSchema
>;

export type UpdateClinicalHandoverInput = z.infer<
  typeof updateClinicalHandoverSchema
>;

export type SearchClinicalHandoversInput = z.infer<
  typeof searchClinicalHandoversSchema
>;