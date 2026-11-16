import { z } from 'zod';

const uuid = z.uuid();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const dateTime = z.string().datetime({ offset: true });
const metadata = z.record(z.string(), z.unknown());
export const emptyActionSchema = z.object({}).strict();
export const cancelOrderSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();
const statuses = ['ordered', 'scheduled', 'in_progress', 'performed', 'completed', 'cancelled', 'legacy_unclassified', 'received', 'in_reporting', 'reported', 'draft', 'preliminary', 'verified', 'amended'] as const;

export const createOrderSchema = z.object({
  serviceRequestId: uuid,
  modality: optionalText(100),
  bodySite: optionalText(200),
}).strict();

export const updateOrderSchema = z.object({
  modality: optionalText(100),
  bodySite: optionalText(200),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'Provide at least one order detail to update.',
});

export const scheduleOrderSchema = z.object({
  scheduledAt: dateTime,
}).strict();

export const searchSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(statuses).optional(),
  patientId: uuid.optional(),
  imagingOrderId: uuid.optional(),
  imagingStudyId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const createStudySchema = z.object({
  imagingOrderId: uuid,
  accessionNumber: optionalText(200),
  studyInstanceUid: z.string().trim().max(64).regex(/^\d+(?:\.\d+)*$/, 'Study Instance UID must use numeric dot-separated components.').nullable().optional(),
  modality: optionalText(100),
  studyDate: dateTime.nullable().optional(),
  externalPacsUrl: z.string().url().refine((value) => new URL(value).protocol === 'https:', 'PACS links must use HTTPS.').nullable().optional(),
  storageReference: optionalText(2000),
  metadata: metadata.optional(),
}).strict();

export const updateStudySchema = z.object({
  accessionNumber: optionalText(200),
  studyInstanceUid: z.string().trim().max(64).regex(/^\d+(?:\.\d+)*$/, 'Study Instance UID must use numeric dot-separated components.').nullable().optional(),
  modality: optionalText(100),
  studyDate: dateTime.nullable().optional(),
  externalPacsUrl: z.string().url().refine((value) => new URL(value).protocol === 'https:', 'PACS links must use HTTPS.').nullable().optional(),
  storageReference: optionalText(2000),
  metadata: metadata.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'Provide at least one study detail to update.',
});

export const createReportSchema = z.object({
  imagingStudyId: uuid,
  radiologistStaffId: uuid.nullable().optional(),
  findings: optionalText(10000),
  impression: optionalText(10000),
  metadata: metadata.optional(),
}).strict();

export const updateReportSchema = z.object({
  radiologistStaffId: uuid.nullable().optional(),
  findings: optionalText(10000),
  impression: optionalText(10000),
  metadata: metadata.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'Provide at least one report detail to update.',
});

export const correctionSchema = z.object({
  reason: z.string().trim().min(8).max(1000),
  findings: optionalText(10000),
  impression: optionalText(10000),
  radiologistStaffId: uuid.nullable().optional(),
  metadata: metadata.optional(),
}).strict().refine((value) =>
  value.findings !== undefined || value.impression !== undefined ||
  value.radiologistStaffId !== undefined || value.metadata !== undefined,
{ message: 'A correction must include at least one revised report field.' });

export const criticalNotificationSchema = z.object({
  recipient: z.string().trim().min(2).max(200),
  contactMethod: z.enum(['phone', 'in_person', 'secure_message', 'other']),
  note: z.string().trim().max(1000).optional(),
}).strict();

export const criticalAcknowledgementSchema = z.object({
  notificationEventId: uuid,
  recipient: z.string().trim().min(2).max(200),
  note: z.string().trim().max(1000).optional(),
}).strict();

export const criticalFollowUpAssignmentSchema = z.object({
  dueAt: dateTime.nullable().optional(),
}).strict();

export const criticalFollowUpCompletionSchema = z.object({
  note: z.string().trim().min(2).max(1000),
}).strict();

export const criticalFindingResolutionSchema = z.object({
  note: z.string().trim().min(2).max(1000),
}).strict();

export const idSchema = uuid;

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;
export type ScheduleOrderInput = z.infer<typeof scheduleOrderSchema>;
export type ImagingSearchInput = z.infer<typeof searchSchema>;
export type CreateStudyInput = z.infer<typeof createStudySchema>;
export type UpdateStudyInput = z.infer<typeof updateStudySchema>;
export type CreateReportInput = z.infer<typeof createReportSchema>;
export type UpdateReportInput = z.infer<typeof updateReportSchema>;
export type CorrectionInput = z.infer<typeof correctionSchema>;
export type CriticalNotificationInput = z.infer<typeof criticalNotificationSchema>;
export type CriticalAcknowledgementInput = z.infer<typeof criticalAcknowledgementSchema>;
export type CriticalFollowUpAssignmentInput = z.infer<typeof criticalFollowUpAssignmentSchema>;
export type CriticalFollowUpCompletionInput = z.infer<typeof criticalFollowUpCompletionSchema>;
export type CriticalFindingResolutionInput = z.infer<typeof criticalFindingResolutionSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
