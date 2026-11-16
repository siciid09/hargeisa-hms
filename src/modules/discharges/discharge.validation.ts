import { z } from 'zod';

export const dischargeAdmissionIdSchema = z.uuid();
const dateTimeSchema = z.string().datetime({ offset: true });
const nullableLongText = z.string().trim().max(10000).nullable().optional();

export const createDischargeSchema = z.object({
  dischargedAt: dateTimeSchema,
  disposition: z.string().trim().min(1).max(255),
  finalDiagnosisSummary: nullableLongText,
  treatmentSummary: nullableLongText,
  dischargeInstructions: nullableLongText,
  followUpPlan: nullableLongText,
  medicationSummary: nullableLongText,
  conditionAtDischarge: nullableLongText,
});

export const updateDischargeSchema = z.object({
  admissionId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  encounterId: z.uuid().optional(),
  dischargedByStaffId: z.uuid().nullable().optional(),
  dischargedAt: dateTimeSchema.optional(),
  disposition: z.string().trim().max(255).nullable().optional(),
  finalDiagnosisSummary: nullableLongText,
  treatmentSummary: nullableLongText,
  dischargeInstructions: nullableLongText,
  followUpPlan: nullableLongText,
  medicationSummary: nullableLongText,
  conditionAtDischarge: nullableLongText,
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const dischargeSearchSchema = z.object({
  admissionId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  encounterId: z.uuid().optional(),
  dischargedByStaffId: z.uuid().optional(),
  disposition: z.string().trim().max(255).optional(),
  dischargedFrom: dateTimeSchema.optional(),
  dischargedTo: dateTimeSchema.optional(),
  q: z.string().trim().max(255).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).refine((data) => !data.dischargedFrom || !data.dischargedTo || data.dischargedFrom <= data.dischargedTo, {
  message: 'The start date must be on or before the end date.',
  path: ['dischargedFrom'],
});
