import { z } from 'zod';

const uuid = z.string().uuid();
const reason = z.string().trim().min(1).max(2000);
const optionalText = z.string().trim().max(4000).nullable().optional();
const timestamp = z.string().datetime({ offset: true });

const dietaryOrderShape = z.object({
  facilityId: uuid,
  patientId: uuid,
  encounterId: uuid,
  admissionId: uuid,
  dietCatalogId: uuid,
  effectiveFrom: timestamp,
  effectiveTo: timestamp.nullable().optional(),
  textureCode: z.string().trim().max(120).nullable().optional(),
  restrictionsAndInstructions: optionalText,
  clinicalInstructions: optionalText,
}).strict();

export const dietaryOrderInput = dietaryOrderShape.superRefine((value, context) => {
  if (value.effectiveTo && new Date(value.effectiveTo) <= new Date(value.effectiveFrom)) {
    context.addIssue({ code: 'custom', path: ['effectiveTo'], message: 'Effective end must be after effective start.' });
  }
});

export const dietaryOrderChangeInput = dietaryOrderShape.omit({
  facilityId: true, patientId: true, encounterId: true, admissionId: true,
}).extend({
  expectedVersion: z.number().int().positive(),
  reason,
}).strict();

export const dietaryDiscontinueInput = z.object({ expectedVersion: z.number().int().positive(), reason }).strict();

export const dietaryHoldInput = z.object({
  facilityId: uuid,
  patientId: uuid,
  encounterId: uuid,
  admissionId: uuid,
  scope: z.enum(['all_meals', 'meal_window']),
  mealWindowId: uuid.nullable().optional(),
  reason,
  sourceReference: z.string().trim().max(240).nullable().optional(),
  startsAt: timestamp.optional(),
  plannedEndAt: timestamp.nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.scope === 'meal_window' && !value.mealWindowId) context.addIssue({ code: 'custom', path: ['mealWindowId'], message: 'A meal window is required for a meal-window hold.' });
  if (value.scope === 'all_meals' && value.mealWindowId) context.addIssue({ code: 'custom', path: ['mealWindowId'], message: 'All-meal holds cannot name a meal window.' });
  if (value.plannedEndAt && value.startsAt && new Date(value.plannedEndAt) < new Date(value.startsAt)) context.addIssue({ code: 'custom', path: ['plannedEndAt'], message: 'Planned end cannot be before start.' });
});

export const dietaryHoldReleaseInput = z.object({ expectedVersion: z.number().int().positive(), reason }).strict();

export const dietaryMealTargetInput = z.object({
  facilityId: uuid,
  admissionId: uuid,
  orderVersion: z.number().int().positive(),
  mealWindowId: uuid,
  serviceDate: z.string().date(),
  destination: z.string().trim().max(240).nullable().optional(),
  reason: reason.optional(),
}).strict();

export const dietaryServiceActionInput = z.object({
  expectedVersion: z.number().int().positive(),
  orderVersion: z.number().int().positive(),
  reason: reason.optional(),
  destination: z.string().trim().max(240).nullable().optional(),
}).strict();

export const dietaryServiceAcknowledgmentInput = z.object({
  expectedVersion: z.number().int().positive(),
  orderVersion: z.number().int().positive(),
  receiverName: z.string().trim().min(1).max(160),
  acknowledgmentNote: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const dietaryServiceResumeInput = z.object({
  expectedVersion: z.number().int().positive(),
  orderVersion: z.number().int().positive(),
  reason,
}).strict();

export const dietaryServiceCorrectionInput = z.object({
  expectedVersion: z.number().int().positive(),
  orderVersion: z.number().int().positive(),
  reason,
  destination: z.string().trim().max(240).nullable().optional(),
}).strict();

export const dietaryServiceReviewInput = z.object({
  facilityId: uuid,
  admissionId: uuid,
  orderVersion: z.number().int().positive(),
  mealWindowId: uuid,
  serviceDate: z.string().date(),
  result: z.enum(['clarified', 'hold']),
  reason,
}).strict();

export const dietaryCatalogInput = z.object({
  facilityId: uuid.nullable().optional(),
  code: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  label: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
}).strict();

export const dietaryCatalogUpdateInput = z.object({
  expectedVersion: z.number().int().positive(),
  label: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  active: z.boolean(),
}).strict();

export const dietaryConfigurationInput = z.object({
  facilityId: uuid,
  expectedVersion: z.number().int().positive().nullable().optional(),
  adultMinimumYears: z.number().int().positive().nullable(),
  textureVocabulary: z.array(z.string().trim().min(1).max(120)).max(100),
  deliveryAcknowledgmentDefault: z.boolean(),
}).strict();

export const dietaryMealWindowInput = z.object({
  facilityId: uuid,
  code: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  label: z.string().trim().min(1).max(160),
  startsAtLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  endsAtLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  acknowledgmentRequired: z.boolean(),
}).strict();

export const dietaryMealWindowUpdateInput = z.object({
  expectedVersion: z.number().int().positive(),
  label: z.string().trim().min(1).max(160),
  startsAtLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  endsAtLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  acknowledgmentRequired: z.boolean(),
  active: z.boolean(),
}).strict().superRefine((value,context)=>{
  if(value.startsAtLocal===value.endsAtLocal)context.addIssue({code:'custom',path:['endsAtLocal'],message:'Meal-window start and end must differ.'});
});

export const dietaryEligibleWardInput = z.object({
  facilityId: uuid,
  wardId: uuid,
}).strict();

export const dietaryEligibleWardUpdateInput = z.object({
  expectedVersion: z.number().int().positive(),
  active: z.boolean(),
}).strict();

export const dietaryIdempotencyInput = z.string().trim().min(8).max(200);
