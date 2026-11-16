import type { NextRequest } from 'next/server';
import { unreadNotificationCountHandler } from '@/modules/notifications/notifications.controller';

export function GET(req: NextRequest) {
  return unreadNotificationCountHandler(req);
}
