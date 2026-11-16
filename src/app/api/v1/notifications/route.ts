import type { NextRequest } from 'next/server';
import { createNotificationHandler, listNotificationsHandler } from '@/modules/notifications/notifications.controller';

export function GET(req: NextRequest) {
  return listNotificationsHandler(req);
}

export function POST(req: NextRequest) {
  return createNotificationHandler(req);
}
