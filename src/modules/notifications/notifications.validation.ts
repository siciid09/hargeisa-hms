import { NOTIFICATION_PRIORITIES } from './notifications.rules.mjs';

export type NotificationPriority = typeof NOTIFICATION_PRIORITIES[number];

export interface CreateNotificationInput {
  recipientUserId: string;
  facilityId: string | null;
  departmentId: string | null;
  notificationType: string;
  priority: NotificationPriority;
  title: string;
  body: string;
  sourceDomain: string | null;
  sourceEntityType: string | null;
  sourceEntityId: string | null;
  actionPath: string | null;
  actionLabel: string | null;
  expiresAt: string | null;
}

export interface NotificationListInput {
  limit: number;
  offset: number;
  status: 'unread' | 'read' | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPE_CODE = /^[a-z][a-z0-9_.-]{1,79}$/;
const SOURCE_CODE = /^[a-z][a-z0-9_-]{1,49}$/;
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

export class NotificationInputError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'NotificationInputError';
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new NotificationInputError('Notification request must be an object.');
  }
  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new NotificationInputError('Notification request contains unsupported fields.');
  }
}

function id(value: unknown, label: string, optional = false): string | null {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new NotificationInputError(`${label} must be a valid identifier.`);
  }
  return value;
}

function text(value: unknown, label: string, min: number, max: number, optional = false): string | null {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string') throw new NotificationInputError(`${label} must be text.`);
  const normalized = value.trim();
  if (normalized.length < min || normalized.length > max) {
    throw new NotificationInputError(`${label} must contain ${min} to ${max} characters.`);
  }
  return normalized;
}

function paired<T>(left: T | null, right: T | null, message: string) {
  if ((left === null) !== (right === null)) throw new NotificationInputError(message);
}

export function parseCreateNotificationInput(value: unknown): CreateNotificationInput {
  const body = asRecord(value);
  onlyKeys(body, [
    'recipientUserId', 'facilityId', 'departmentId', 'notificationType', 'priority', 'title', 'body',
    'sourceDomain', 'sourceEntityType', 'sourceEntityId', 'actionPath', 'actionLabel', 'expiresAt',
  ]);

  const notificationType = text(body.notificationType, 'Notification type', 2, 80)!;
  if (!TYPE_CODE.test(notificationType)) throw new NotificationInputError('Notification type must be a lowercase category code.');
  const priority = body.priority === undefined ? 'normal' : body.priority;
  if (typeof priority !== 'string' || !NOTIFICATION_PRIORITIES.includes(priority)) {
    throw new NotificationInputError('Notification priority is not supported.');
  }

  const sourceDomain = text(body.sourceDomain, 'Source domain', 2, 50, true);
  const sourceEntityType = text(body.sourceEntityType, 'Source entity type', 2, 50, true);
  const sourceEntityId = id(body.sourceEntityId, 'Source entity', true);
  if (sourceDomain !== null && !SOURCE_CODE.test(sourceDomain)) throw new NotificationInputError('Source domain is not supported.');
  if (sourceEntityType !== null && !SOURCE_CODE.test(sourceEntityType)) throw new NotificationInputError('Source entity type is not supported.');
  if ([sourceDomain, sourceEntityType, sourceEntityId].some((part) => part !== null)
    && [sourceDomain, sourceEntityType, sourceEntityId].some((part) => part === null)) {
    throw new NotificationInputError('Source domain, entity type, and entity identifier must be supplied together.');
  }

  const actionPath = text(body.actionPath, 'Action path', 1, 500, true);
  const actionLabel = text(body.actionLabel, 'Action label', 1, 60, true);
  paired(actionPath, actionLabel, 'Action path and action label must be supplied together.');
  if (actionPath !== null && (!actionPath.startsWith('/') || actionPath.startsWith('//') || actionPath.includes('\\'))) {
    throw new NotificationInputError('Action path must be a safe in-app path.');
  }

  const expiresRaw = body.expiresAt;
  let expiresAt: string | null = null;
  if (expiresRaw !== undefined && expiresRaw !== null && expiresRaw !== '') {
    if (typeof expiresRaw !== 'string' || !ISO_WITH_ZONE.test(expiresRaw) || !Number.isFinite(Date.parse(expiresRaw))) {
      throw new NotificationInputError('Expiration must be an ISO timestamp with a timezone.');
    }
    expiresAt = new Date(expiresRaw).toISOString();
    if (Date.parse(expiresAt) <= Date.now()) throw new NotificationInputError('Expiration must be in the future.');
  }

  const facilityId = id(body.facilityId, 'Facility', true);
  const departmentId = id(body.departmentId, 'Department', true);
  if (departmentId !== null && facilityId === null) {
    throw new NotificationInputError('Department scope requires a facility.');
  }

  return {
    recipientUserId: id(body.recipientUserId, 'Recipient')!,
    facilityId,
    departmentId,
    notificationType,
    priority: priority as NotificationPriority,
    title: text(body.title, 'Title', 2, 180)!,
    body: text(body.body, 'Message', 1, 2000)!,
    sourceDomain,
    sourceEntityType,
    sourceEntityId,
    actionPath,
    actionLabel,
    expiresAt,
  };
}

export function parseNotificationListInput(searchParams: URLSearchParams): NotificationListInput {
  for (const key of searchParams.keys()) {
    if (!['limit', 'offset', 'status'].includes(key)) throw new NotificationInputError('Notification filters contain unsupported fields.');
  }
  const limitRaw = searchParams.get('limit');
  const offsetRaw = searchParams.get('offset');
  const statusRaw = searchParams.get('status');
  const limit = limitRaw === null ? 50 : Number(limitRaw);
  const offset = offsetRaw === null ? 0 : Number(offsetRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new NotificationInputError('Limit must be between 1 and 100.');
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000) throw new NotificationInputError('Offset must be between 0 and 10000.');
  if (statusRaw !== null && statusRaw !== 'unread' && statusRaw !== 'read') {
    throw new NotificationInputError('Status must be unread or read.');
  }
  return { limit, offset, status: statusRaw };
}

export function parseNotificationId(value: string): string {
  if (!UUID.test(value)) throw new NotificationInputError('Notification identifier must be valid.');
  return value;
}

export function parseNotificationIdempotencyKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 200) {
    throw new NotificationInputError('Idempotency-Key must contain 8 to 200 characters.');
  }
  return value.trim();
}
