import { z } from 'zod';
import { ValidationError } from '@/lib/errors';
import { SUPPORT_CATEGORIES, SUPPORT_PRIORITIES, SUPPORT_STATUSES } from './support.rules.mjs';

const uuid = z.uuid();
const reason = z.string().trim().min(2).max(1000);
const baseAction = z.object({ expectedVersion: z.number().int().positive() }).strict();

export const createSupportTicketSchema = z.object({
  facilityId: uuid.nullable().optional(),
  departmentId: uuid.nullable().optional(),
  category: z.enum(SUPPORT_CATEGORIES),
  priority: z.enum(SUPPORT_PRIORITIES).default('normal'),
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().min(3).max(4000),
}).strict();

export const listSupportTicketsSchema = z.object({
  facilityId: uuid.optional(),
  departmentId: uuid.optional(),
  status: z.enum(SUPPORT_STATUSES).optional(),
  priority: z.enum(SUPPORT_PRIORITIES).optional(),
  category: z.enum(SUPPORT_CATEGORIES).optional(),
  assignedStaffId: uuid.optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();

export const actionSchemas = {
  triage: baseAction.extend({ reason: reason.optional() }).strict(),
  assign: baseAction.extend({ staffId: uuid, reason: reason.optional() }).strict(),
  reassign: baseAction.extend({ staffId: uuid, reason: reason.optional() }).strict(),
  start: baseAction.extend({ reason: reason.optional() }).strict(),
  wait: baseAction.extend({ reason }).strict(),
  resume: baseAction.extend({ reason: reason.optional() }).strict(),
  resolve: baseAction.extend({ resolutionSummary: z.string().trim().min(2).max(2000) }).strict(),
  close: baseAction.extend({ reason: reason.optional() }).strict(),
  cancel: baseAction.extend({ reason }).strict(),
} as const;

export type CreateSupportTicketInput = z.infer<typeof createSupportTicketSchema>;
export type ListSupportTicketsInput = z.infer<typeof listSupportTicketsSchema>;
export type SupportAction = keyof typeof actionSchemas;
export type SupportActionInput = { expectedVersion: number; staffId?: string; reason?: string; resolutionSummary?: string };

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError(`${label} is invalid.`, result.error.flatten());
  return result.data;
}

export function parseCreateSupportTicketInput(value: unknown) {
  return parse(createSupportTicketSchema, value, 'Support ticket');
}

export function parseListSupportTicketsInput(value: unknown) {
  return parse(listSupportTicketsSchema, value, 'Support ticket filters');
}

export function parseSupportActionInput(action: SupportAction, value: unknown) {
  return parse(actionSchemas[action], value, `Support ${action} action`);
}

export function parseSupportIdempotencyKey(value: string | null) {
  if (!value || value.length < 8 || value.length > 200 || value.trim() !== value) {
    throw new ValidationError('Idempotency-Key must contain between 8 and 200 non-padded characters.');
  }
  return value;
}
