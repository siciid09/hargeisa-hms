import { z } from 'zod';
import { bloodPressureProblem, icuValueProblem } from '@/lib/vitals';

const uuid = z.uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const optionalDateTime = z.string().datetime({ offset: true }).nullable().optional();
/** Something that happened: never in the future (5 minutes allowed for clocks that differ). */
const pastDateTime = z.string().datetime({ offset: true }).refine((v) => Date.parse(v) <= Date.now() + 300_000, 'The time cannot be in the future.');
const optionalPastDateTime = pastDateTime.nullable().optional();
const numeric = z.number().finite().nullable().optional();

export const idempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);

export const searchSchema = z.object({
  facilityId: uuid.optional(),
  patientId: uuid.optional(),
  status: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createUnitSchema = z.object({
  facilityId: uuid,
  departmentId: uuid.nullable().optional(),
  locationId: uuid.nullable().optional(),
  code: text(50),
  name: text(200),
  icuType: optionalText(50),
  description: optionalText(5000),
  capacity: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

export const updateUnitSchema = createUnitSchema.partial().omit({ facilityId: true }).refine((value) => Object.keys(value).length > 0);

export const createBedSchema = z.object({
  icuUnitId: uuid.optional(),
  bedId: uuid.optional(),
  wardId: uuid.optional(),
  roomId: uuid.nullable().optional(),
  locationId: uuid.nullable().optional(),
  bedNumber: text(50),
  bedType: optionalText(50),
  operationalStatus: optionalText(100),
  metadata: z.record(z.string(), z.unknown()).optional(),
  monitoringLevel: optionalText(50),
  hasCardiacMonitor: z.boolean().default(false),
  hasVentilator: z.boolean().default(false),
  hasOxygen: z.boolean().default(false),
  hasSuction: z.boolean().default(false),
  notes: optionalText(5000),
  isActive: z.boolean().default(true),
}).refine((value) => Boolean(value.wardId || (value.icuUnitId && value.bedId)), { message: 'Provide a wardId, or both icuUnitId and bedId, to create a shared physical bed.' });

export const createStaySchema = z.object({
  facilityId: uuid,
  patientId: uuid,
  encounterId: uuid,
  admissionId: uuid.optional(),
  icuUnitId: uuid,
  icuBedId: uuid.optional(),
  stayNumber: text(100),
  admissionDatetime: z.string().datetime({ offset: true }),
  admissionSource: optionalText(50),
  admissionReason: optionalText(5000),
  primaryDiagnosis: optionalText(5000),
  acuityLevel: optionalText(30),
  attendingStaffId: uuid.nullable().optional(),
  status: z.enum(['planned', 'awaiting_admission']).default('planned'),
});

export const updateBedCompatibilitySchema = z.object({
  wardId: uuid.optional(),
  roomId: uuid.nullable().optional(),
  locationId: uuid.nullable().optional(),
  bedNumber: text(100).optional(),
  bedType: optionalText(100),
  operationalStatus: text(100).optional(),
  active: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  monitoringLevel: optionalText(50),
  hasCardiacMonitor: z.boolean().optional(),
  hasVentilator: z.boolean().optional(),
  hasOxygen: z.boolean().optional(),
  hasSuction: z.boolean().optional(),
  notes: optionalText(5000),
  isActive: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);

export const createDischargeSummarySchema = z.object({
  summaryDatetime: optionalPastDateTime,
  admissionSummary: optionalText(10000),
  majorEvents: optionalText(10000),
  procedures: optionalText(10000),
  treatments: optionalText(10000),
  medications: optionalText(10000),
  clinicalCourse: optionalText(10000),
  conditionAtTransfer: optionalText(5000),
  outstandingIssues: optionalText(5000),
  followUpPlan: optionalText(5000),
  destination: optionalText(100),
  notes: optionalText(5000),
});

export const stayActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('await-admission'), expectedVersion: z.number().int().positive() }),
  z.object({ action: z.literal('admit'), expectedVersion: z.number().int().positive() }),
  z.object({ action: z.literal('activate'), expectedVersion: z.number().int().positive() }),
  z.object({ action: z.literal('cancel'), expectedVersion: z.number().int().positive(), reason: text(2000) }),
  z.object({ action: z.literal('request-discharge'), expectedVersion: z.number().int().positive() }),
  z.object({ action: z.literal('resume-care'), expectedVersion: z.number().int().positive() }),
  z.object({ action: z.literal('discharge'), expectedVersion: z.number().int().positive(), at: pastDateTime, reason: text(2000), destination: text(100), summary: createDischargeSummarySchema.optional() }),
  z.object({ action: z.literal('death'), expectedVersion: z.number().int().positive(), at: pastDateTime, reason: text(2000), summary: createDischargeSummarySchema.optional() }),
  z.object({ action: z.literal('transfer-out'), expectedVersion: z.number().int().positive(), at: pastDateTime, reason: text(2000), destination: text(100), transferId: uuid }),
  z.object({ action: z.literal('assign-bed'), expectedVersion: z.number().int().positive(), icuBedId: uuid, reason: optionalText(2000), notes: optionalText(5000) }),
  z.object({ action: z.literal('release-bed'), expectedVersion: z.number().int().positive(), reason: text(2000), notes: optionalText(5000) }),
  z.object({ action: z.literal('assign-ventilator'), expectedVersion: z.number().int().positive(), ventilatorId: uuid, reason: text(2000), notes: optionalText(5000) }),
  z.object({ action: z.literal('release-ventilator'), expectedVersion: z.number().int().positive(), assignmentId: uuid, reason: text(2000), notes: optionalText(5000) }),
  z.object({ action: z.literal('assign-staff'), expectedVersion: z.number().int().positive(), staffId: uuid, role: text(100), startsAt: optionalDateTime, reason: text(2000), context: optionalText(2000) }),
  z.object({ action: z.literal('release-staff'), expectedVersion: z.number().int().positive(), assignmentId: uuid, endsAt: optionalDateTime }),
]);

export const createMonitoringSchema = z.object({
  recordedAt: optionalPastDateTime,
  heartRate: numeric,
  respiratoryRate: numeric,
  systolicBp: numeric,
  diastolicBp: numeric,
  meanArterialPressure: numeric,
  oxygenSaturation: numeric,
  temperature: numeric,
  glucose: numeric,
  consciousnessLevel: optionalText(50),
  painScore: numeric,
  oxygenSupport: optionalText(100),
  oxygenFlow: numeric,
  oxygenUnit: optionalText(30),
  neurologicalStatus: optionalText(5000),
  respiratoryStatus: optionalText(5000),
  cardiovascularStatus: optionalText(5000),
  otherFindings: optionalText(5000),
  source: z.enum(['manual', 'device', 'import']).default('manual'),
  supersedesId: uuid.optional(),
  correctionReason: optionalText(2000),
}).superRefine((value, ctx) => {
  if (Boolean(value.supersedesId) !== Boolean(value.correctionReason?.trim())) {
    ctx.addIssue({ code: 'custom', path: ['correctionReason'], message: 'Corrections require both supersedesId and correctionReason.' });
  }
  for (const [field, entry] of Object.entries(value)) {
    const problem = icuValueProblem(field, entry);
    if (problem) ctx.addIssue({ code: 'custom', path: [field], message: problem });
  }
  // The older one-measure-per-record API sends the two pressures separately.
  const single = value.otherFindings?.startsWith('legacy-observation-v1:');
  const pressure = single && (value.systolicBp == null || value.diastolicBp == null) ? null : bloodPressureProblem(value.systolicBp, value.diastolicBp);
  if (pressure) ctx.addIssue({ code: 'custom', path: ['systolicBp'], message: pressure });
});

const assessmentDraftFieldsSchema = z.object({
  assessmentDatetime: optionalPastDateTime,
  assessmentType: optionalText(50),
  airwayStatus: optionalText(5000),
  breathingStatus: optionalText(5000),
  circulationStatus: optionalText(5000),
  neurologicalStatus: optionalText(5000),
  renalStatus: optionalText(5000),
  gastrointestinalStatus: optionalText(5000),
  infectionStatus: optionalText(5000),
  skinStatus: optionalText(5000),
  mobilityStatus: optionalText(5000),
  nutritionStatus: optionalText(5000),
  fluidStatus: optionalText(5000),
  assessmentSummary: optionalText(10000),
  clinicalPlan: optionalText(10000),
});

export const createAssessmentSchema = assessmentDraftFieldsSchema.extend({
  supersedesId: uuid.optional(),
  correctionReason: optionalText(2000),
}).superRefine((value, ctx) => {
  if (Boolean(value.supersedesId) !== Boolean(value.correctionReason?.trim())) {
    ctx.addIssue({ code: 'custom', path: ['correctionReason'], message: 'Corrections require both supersedesId and correctionReason.' });
  }
});

export const updateAssessmentDraftSchema = assessmentDraftFieldsSchema
  .extend({ assessmentDatetime: pastDateTime.optional() })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one assessment field is required.' });

export const createFluidSchema = z.object({
  recordDatetime: optionalPastDateTime,
  recordType: z.enum(['intake', 'output']),
  category: optionalText(100),
  amount: z.number().finite().nonnegative(),
  unit: text(30).default('ml'),
  sourceDescription: optionalText(2000),
  notes: optionalText(5000),
  supersedesId: uuid.optional(),
  correctionReason: optionalText(2000),
}).superRefine((value, ctx) => {
  if (Boolean(value.supersedesId) !== Boolean(value.correctionReason?.trim())) {
    ctx.addIssue({ code: 'custom', path: ['correctionReason'], message: 'Corrections require both supersedesId and correctionReason.' });
  }
});

export const createRoundSchema = z.object({
  roundDatetime: optionalPastDateTime,
  roundType: optionalText(50),
  participants: optionalText(5000),
  clinicalSummary: optionalText(10000),
  assessment: optionalText(10000),
  plan: optionalText(10000),
  pendingActions: optionalText(5000),
  escalationRequired: z.boolean().default(false),
  escalationNotes: optionalText(5000),
});

export const createClinicalEventSchema = z.object({
  eventDatetime: optionalPastDateTime,
  eventType: text(100),
  severity: optionalText(30),
  description: optionalText(10000),
  intervention: optionalText(10000),
  outcome: optionalText(10000),
});

export const createHandoverSchema = z.object({
  handoverDatetime: optionalPastDateTime,
  toStaffId: uuid,
  shift: optionalText(50),
  clinicalSummary: optionalText(10000),
  currentCondition: optionalText(5000),
  activeProblems: optionalText(5000),
  medications: optionalText(5000),
  devices: optionalText(5000),
  pendingTasks: optionalText(5000),
  risks: optionalText(5000),
  escalationPlan: optionalText(5000),
  notes: optionalText(5000),
});

export const createVentilatorSchema = z.object({
  facilityId: uuid,
  assetId: uuid.nullable().optional(),
  equipmentCode: optionalText(100),
  manufacturer: optionalText(150),
  model: optionalText(150),
  serialNumber: optionalText(150),
  ventilatorType: optionalText(100),
  notes: optionalText(5000),
});

export const createVentilatorSettingSchema = z.object({
  ventilatorAssignmentId: uuid,
  recordedAt: optionalPastDateTime,
  mode: optionalText(100),
  fio2: numeric,
  peep: numeric,
  pressureSupport: numeric,
  tidalVolume: numeric,
  respiratoryRate: numeric,
  inspiratoryPressure: numeric,
  inspiratoryTime: numeric,
  flowRate: numeric,
  targetSaturation: numeric,
  actualSaturation: numeric,
  otherSettings: z.record(z.string(), z.unknown()).nullable().optional(),
  clinicalReason: optionalText(2000),
  notes: optionalText(5000),
  supersedesId: uuid.optional(),
  correctionReason: optionalText(2000),
}).superRefine((value, ctx) => {
  if (Boolean(value.supersedesId) !== Boolean(value.correctionReason?.trim())) {
    ctx.addIssue({ code: 'custom', path: ['correctionReason'], message: 'Corrections require both supersedesId and correctionReason.' });
  }
});

export const createVentilatorEventSchema = z.object({
  ventilatorAssignmentId: uuid,
  eventDatetime: optionalPastDateTime,
  eventType: text(60),
  severity: optionalText(30),
  description: optionalText(10000),
  actionTaken: optionalText(10000),
  resolvedAt: optionalDateTime,
  supersedesId: uuid.optional(),
  correctionReason: optionalText(2000),
}).superRefine((value, ctx) => {
  if (Boolean(value.supersedesId) !== Boolean(value.correctionReason?.trim())) {
    ctx.addIssue({ code: 'custom', path: ['correctionReason'], message: 'Corrections require both supersedesId and correctionReason.' });
  }
});

export type CreateUnitInput = z.infer<typeof createUnitSchema>;
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
export type CreateBedInput = z.infer<typeof createBedSchema>;
export type CreateStayInput = z.infer<typeof createStaySchema>;
export type StayActionInput = z.infer<typeof stayActionSchema>;
export type RecordInput = z.infer<typeof createMonitoringSchema> | z.infer<typeof createAssessmentSchema> | z.infer<typeof createFluidSchema> | z.infer<typeof createRoundSchema> | z.infer<typeof createClinicalEventSchema> | z.infer<typeof createHandoverSchema> | z.infer<typeof createDischargeSummarySchema> | z.infer<typeof createVentilatorSettingSchema> | z.infer<typeof createVentilatorEventSchema>;
