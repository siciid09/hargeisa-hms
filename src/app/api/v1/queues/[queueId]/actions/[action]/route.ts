import type { NextRequest } from 'next/server';

import { queueActionHandler } from '@/modules/queue-entries/queue-board';

// POST /api/v1/queues/{queueId}/actions/{join|call-next}
export async function POST(req: NextRequest, { params }: { params: Promise<{ queueId: string; action: string }> }) {
  const { queueId, action } = await params;
  return queueActionHandler(req, { queueId, action });
}
