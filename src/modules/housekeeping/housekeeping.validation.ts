import { TASK_PRIORITIES, TASK_STATUSES, TASK_TYPES } from './housekeeping.rules.mjs';

export type HousekeepingTaskType = typeof TASK_TYPES[number];
export type HousekeepingPriority = typeof TASK_PRIORITIES[number];
export type HousekeepingStatus = typeof TASK_STATUSES[number];

export interface CreateHousekeepingTaskInput {
  facilityId: string;
  departmentId: string | null;
  locationId: string | null;
  taskType: HousekeepingTaskType;
  title: string;
  description: string | null;
  priority: HousekeepingPriority;
}

export interface HousekeepingListInput {
  facilityId: string | null;
  departmentId: string | null;
  status: HousekeepingStatus | null;
  priority: HousekeepingPriority | null;
  search: string | null;
  limit: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

export class HousekeepingInputError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'HousekeepingInputError';
  }
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HousekeepingInputError(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, allowed: string[], label: string) {
  const unsupported = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unsupported.length) {
    throw new HousekeepingInputError(`${label} contains unsupported fields.`);
  }
}

function identifier(value: unknown, label: string, optional = false): string | null {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new HousekeepingInputError(`${label} must be a valid identifier.`);
  }
  return value;
}

function shortText(value: unknown, label: string, min: number, max: number, optional = false): string | null {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string') throw new HousekeepingInputError(`${label} must be text.`);
  const normalized = value.trim();
  if (normalized.length < min || normalized.length > max) {
    throw new HousekeepingInputError(`${label} must contain ${min} to ${max} characters.`);
  }
  return normalized;
}

function choice<T extends string>(value: unknown, values: readonly string[], label: string, fallback?: T): T {
  const chosen = value === undefined && fallback ? fallback : value;
  if (typeof chosen !== 'string' || !values.includes(chosen)) {
    throw new HousekeepingInputError(`${label} is not supported.`);
  }
  return chosen as T;
}

export function parseCreateTaskInput(value: unknown): CreateHousekeepingTaskInput {
  const body = asRecord(value, 'Housekeeping request');
  onlyKeys(body, ['facilityId', 'departmentId', 'locationId', 'taskType', 'title', 'description', 'priority'], 'Housekeeping request');
  return {
    facilityId: identifier(body.facilityId, 'Facility')!,
    departmentId: identifier(body.departmentId, 'Department', true),
    locationId: identifier(body.locationId, 'Location', true),
    taskType: choice(body.taskType, TASK_TYPES, 'Task type'),
    title: shortText(body.title, 'Task title', 2, 180)!,
    description: shortText(body.description, 'Task description', 1, 2000, true),
    priority: choice(body.priority, TASK_PRIORITIES, 'Priority', 'standard'),
  };
}

export function parseHousekeepingListInput(searchParams: URLSearchParams): HousekeepingListInput {
  const facilityRaw = searchParams.get('facilityId');
  const departmentRaw = searchParams.get('departmentId');
  const statusRaw = searchParams.get('status');
  const priorityRaw = searchParams.get('priority');
  const searchRaw = searchParams.get('search');
  const limitRaw = searchParams.get('limit');
  for (const key of searchParams.keys()) {
    if (!['facilityId', 'departmentId', 'status', 'priority', 'search', 'limit'].includes(key)) {
      throw new HousekeepingInputError('Housekeeping filters contain unsupported fields.');
    }
  }
  const limit = limitRaw === null ? 100 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new HousekeepingInputError('Limit must be between 1 and 200.');
  }
  return {
    facilityId: identifier(facilityRaw, 'Facility', true),
    departmentId: identifier(departmentRaw, 'Department', true),
    status: statusRaw === null ? null : choice(statusRaw, TASK_STATUSES, 'Status'),
    priority: priorityRaw === null ? null : choice(priorityRaw, TASK_PRIORITIES, 'Priority'),
    search: searchRaw === null ? null : shortText(searchRaw, 'Search', 1, 100),
    limit,
  };
}

export function parseHousekeepingScopeInput(searchParams: URLSearchParams): { facilityId: string; departmentId: string | null } {
  for (const key of searchParams.keys()) {
    if (!['facilityId', 'departmentId'].includes(key)) {
      throw new HousekeepingInputError('Housekeeping scope filters contain unsupported fields.');
    }
  }
  return {
    facilityId: identifier(searchParams.get('facilityId'), 'Facility')!,
    departmentId: identifier(searchParams.get('departmentId'), 'Department', true),
  };
}

export function parseTaskActionInput(action: string, value: unknown) {
  const body = asRecord(value, 'Housekeeping action');
  const expectedVersion = body.expectedVersion;
  if (!Number.isSafeInteger(expectedVersion) || Number(expectedVersion) < 1) {
    throw new HousekeepingInputError('A positive expectedVersion is required.');
  }
  if (action === 'schedule') {
    onlyKeys(body, ['expectedVersion', 'scheduledAt'], 'Schedule action');
    if (typeof body.scheduledAt !== 'string' || !ISO_WITH_ZONE.test(body.scheduledAt) || !Number.isFinite(Date.parse(body.scheduledAt))) {
      throw new HousekeepingInputError('A valid scheduledAt timestamp with a timezone is required.');
    }
    return { expectedVersion: Number(expectedVersion), scheduledAt: new Date(body.scheduledAt).toISOString() };
  }
  if (action === 'assign' || action === 'reassign') {
    onlyKeys(body, ['expectedVersion', 'staffId'], 'Assignment action');
    return { expectedVersion: Number(expectedVersion), staffId: identifier(body.staffId, 'Staff member')! };
  }
  if (action === 'complete') {
    onlyKeys(body, ['expectedVersion', 'completionNote'], 'Completion action');
    return { expectedVersion: Number(expectedVersion), completionNote: shortText(body.completionNote, 'Completion note', 1, 500, true) };
  }
  if (action === 'rework' || action === 'cancel') {
    onlyKeys(body, ['expectedVersion', 'reason'], 'Housekeeping action');
    return { expectedVersion: Number(expectedVersion), reason: shortText(body.reason, 'Reason', 2, 500)! };
  }
  onlyKeys(body, ['expectedVersion'], 'Housekeeping action');
  return { expectedVersion: Number(expectedVersion) };
}

