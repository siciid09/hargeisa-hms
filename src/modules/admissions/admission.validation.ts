import { z } from 'zod';

const uuidSchema = z.uuid();
export const admissionIdSchema = uuidSchema;
const dateTimeSchema = z.string().datetime({ offset: true });
const nullableText255 = z.string().trim().max(255).nullable().optional();
const nullableReason = z.string().trim().max(5000).nullable().optional();

function datesAreOrdered(admittedAt?: string, expectedDischargeAt?: string | null) {
  return !admittedAt || !expectedDischargeAt || admittedAt <= expectedDischargeAt;
}

export const createAdmissionSchema = z.object({
  encounterId: uuidSchema,
  patientId: uuidSchema,
  admissionType: nullableText255,
  admissionSource: nullableText255,
  admissionReason: nullableReason,
  admittedAt: dateTimeSchema,
  expectedDischargeAt: dateTimeSchema.nullable().optional(),
  departmentId: uuidSchema.nullable().optional(),
}).refine((data) => datesAreOrdered(data.admittedAt, data.expectedDischargeAt), {
  message: 'Admission time must be before the expected discharge time.',
  path: ['expectedDischargeAt'],
});

export const updateAdmissionSchema = z.object({
  admissionType: nullableText255,
  admissionSource: nullableText255,
  admissionReason: nullableReason,
  admittedAt: dateTimeSchema.optional(),
  expectedDischargeAt: dateTimeSchema.nullable().optional(),
}).refine((data) => datesAreOrdered(data.admittedAt, data.expectedDischargeAt), {
  message: 'Admission time must be before the expected discharge time.',
  path: ['expectedDischargeAt'],
});

export const admissionSearchSchema = z.object({
  encounterId: uuidSchema.optional(),
  patientId: uuidSchema.optional(),
  admissionNumber: z.string().trim().max(100).optional(),
  admissionType: z.string().trim().max(255).optional(),
  admissionSource: z.string().trim().max(255).optional(),
  status: z.enum(['admitted', 'discharged']).optional(),
  admittedFrom: dateTimeSchema.optional(),
  admittedTo: dateTimeSchema.optional(),
  facilityName: z.string().trim().max(255).optional(),
  departmentName: z.string().trim().max(255).optional(),
  wardName: z.string().trim().max(255).optional(),
  // Admissions tiles: admitted patients with no current bed; discharges since a time.
  noBed: z.enum(['true']).optional(),
  dischargedFrom: dateTimeSchema.optional(),
  q: z.string().trim().max(255).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).refine((data) => !data.admittedFrom || !data.admittedTo || data.admittedFrom <= data.admittedTo, {
  message: 'The start date must be on or before the end date.',
  path: ['admittedFrom'],
});
