import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NotificationInputError,
  parseCreateNotificationInput,
  parseNotificationId,
  parseNotificationIdempotencyKey,
  parseNotificationListInput,
} from '../src/modules/notifications/notifications.validation.ts';

const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function request(overrides = {}) {
  return {
    recipientUserId: uuid,
    notificationType: 'appointment.reminder',
    title: 'Upcoming appointment',
    body: 'A scheduled visit is approaching.',
    priority: 'high',
    ...overrides,
  };
}

test('notification creation accepts a bounded, normalized in-app payload', () => {
  const parsed = parseCreateNotificationInput(request({ actionPath: '/appointments', actionLabel: 'Open appointment' }));
  assert.equal(parsed.title, 'Upcoming appointment');
  assert.equal(parsed.priority, 'high');
  assert.equal(parsed.actionPath, '/appointments');
  assert.equal(parsed.facilityId, null);
});

test('notification creation rejects client-supplied tenant and actor identity', () => {
  assert.throws(() => parseCreateNotificationInput(request({ organizationId: uuid })), NotificationInputError);
  assert.throws(() => parseCreateNotificationInput(request({ createdByUserId: uuid })), NotificationInputError);
  assert.throws(() => parseCreateNotificationInput(request({ recipientStaffId: uuid })), NotificationInputError);
});

test('notification validation rejects unsafe actions, partial sources, and department without facility', () => {
  assert.throws(() => parseCreateNotificationInput(request({ actionPath: 'https://example.invalid', actionLabel: 'Open' })), NotificationInputError);
  assert.throws(() => parseCreateNotificationInput(request({ actionPath: '//example.invalid', actionLabel: 'Open' })), NotificationInputError);
  assert.throws(() => parseCreateNotificationInput(request({ sourceDomain: 'appointments' })), NotificationInputError);
  assert.throws(() => parseCreateNotificationInput(request({ departmentId: uuid })), NotificationInputError);
});

test('notification list is bounded and rejects unknown filters', () => {
  assert.deepEqual(parseNotificationListInput(new URLSearchParams('limit=30&offset=60&status=unread')), { limit: 30, offset: 60, status: 'unread' });
  assert.throws(() => parseNotificationListInput(new URLSearchParams('limit=500')), NotificationInputError);
  assert.throws(() => parseNotificationListInput(new URLSearchParams('status=deleted')), NotificationInputError);
  assert.throws(() => parseNotificationListInput(new URLSearchParams('organizationId=' + uuid)), NotificationInputError);
});

test('notification identifiers and idempotency keys are validated', () => {
  assert.equal(parseNotificationId(uuid), uuid);
  assert.throws(() => parseNotificationId('invalid'), NotificationInputError);
  assert.equal(parseNotificationIdempotencyKey('request-key-01'), 'request-key-01');
  assert.throws(() => parseNotificationIdempotencyKey('short'), NotificationInputError);
});
