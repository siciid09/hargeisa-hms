import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canTransitionNotification,
  canonicalNotificationPayload,
  isNotificationExpired,
} from '../src/modules/notifications/notifications.rules.mjs';

test('notification lifecycle is one-way from unread to read', () => {
  assert.equal(canTransitionNotification('unread', 'read'), true);
  assert.equal(canTransitionNotification('read', 'unread'), false);
  assert.equal(canTransitionNotification('read', 'read'), false);
  assert.equal(canTransitionNotification('unread', 'deleted'), false);
});

test('expired notifications are determined against the supplied clock', () => {
  assert.equal(isNotificationExpired('2026-10-05T10:00:00.000Z', Date.parse('2026-10-05T10:00:00.000Z')), true);
  assert.equal(isNotificationExpired('2026-10-05T10:00:01.000Z', Date.parse('2026-10-05T10:00:00.000Z')), false);
  assert.equal(isNotificationExpired(null, Date.parse('2026-10-05T10:00:00.000Z')), false);
});

test('canonical creation payload contains only the normalized request fields', () => {
  const payload = {
    recipientUserId: 'user', facilityId: null, departmentId: null,
    notificationType: 'appointment.reminder', priority: 'normal', title: 'Check in', body: 'Your visit is soon.',
    sourceDomain: null, sourceEntityType: null, sourceEntityId: null,
    actionPath: null, actionLabel: null, expiresAt: null,
  };
  assert.equal(canonicalNotificationPayload(payload), JSON.stringify(payload));
});
