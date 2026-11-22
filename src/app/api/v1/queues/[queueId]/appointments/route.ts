import type { NextRequest } from 'next/server';

import { queueAppointmentsHandler } from '@/modules/queue-entries/queue-board';

// Today's appointments for this clinic that are not checked in yet.
export async function GET(req: NextRequest, { params }: { params: Promise<{ queueId: string }> }) {
  const { queueId } = await params;
  return queueAppointmentsHandler(req, { queueId });
}
