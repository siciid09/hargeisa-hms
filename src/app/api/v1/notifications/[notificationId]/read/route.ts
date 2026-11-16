import type { NextRequest } from 'next/server';
import { markNotificationReadHandler } from '@/modules/notifications/notifications.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ notificationId: string }> }) {
  const { notificationId } = await params;
  return markNotificationReadHandler(req, notificationId);
}
