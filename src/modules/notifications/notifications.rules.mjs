export const NOTIFICATION_PRIORITIES = Object.freeze(['low', 'normal', 'high', 'urgent']);
export const NOTIFICATION_STATUSES = Object.freeze(['unread', 'read']);

export function canTransitionNotification(from, to) {
  return from === 'unread' && to === 'read';
}

export function isNotificationExpired(expiresAt, now = Date.now()) {
  return expiresAt !== null && expiresAt !== undefined && Date.parse(expiresAt) <= now;
}

export function canonicalNotificationPayload(input) {
  return JSON.stringify({
    recipientUserId: input.recipientUserId,
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    notificationType: input.notificationType,
    priority: input.priority,
    title: input.title,
    body: input.body,
    sourceDomain: input.sourceDomain,
    sourceEntityType: input.sourceEntityType,
    sourceEntityId: input.sourceEntityId,
    actionPath: input.actionPath,
    actionLabel: input.actionLabel,
    expiresAt: input.expiresAt,
  });
}
