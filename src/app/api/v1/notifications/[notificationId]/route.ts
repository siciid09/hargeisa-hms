import type { NextRequest } from 'next/server';
import { getNotificationHandler } from '@/modules/notifications/notifications.controller';

export async function GET(req: NextRequest, { params }: { params: Promise<{ notificationId: string }> }) {
  const { notificationId } = await params;
  return getNotificationHandler(req, notificationId);
}
