import type { NextRequest } from 'next/server';

import { queueBoardHandler } from '@/modules/queue-entries/queue-board';

// Live queue board: active entries by priority plus today's closed entries.
export async function GET(req: NextRequest, { params }: { params: Promise<{ queueId: string }> }) {
  const { queueId } = await params;
  return queueBoardHandler(req, { queueId });
}
