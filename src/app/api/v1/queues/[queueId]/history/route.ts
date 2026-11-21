import type { NextRequest } from 'next/server';

import { queueHistoryHandler } from '@/modules/queue-entries/queue-board';

// Past and present entries of this queue matching a patient name, MRN, phone or ticket.
export async function GET(req: NextRequest, { params }: { params: Promise<{ queueId: string }> }) {
  const { queueId } = await params;
  return queueHistoryHandler(req, { queueId });
}
