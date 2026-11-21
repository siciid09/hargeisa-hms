import type { NextRequest } from 'next/server';

import { queueStaffHandler } from '@/modules/queue-entries/queue-board';

// Doctors (active clinical staff of the queue's department) who can be picked at check-in.
export async function GET(req: NextRequest, { params }: { params: Promise<{ queueId: string }> }) {
  const { queueId } = await params;
  return queueStaffHandler(req, { queueId });
}
