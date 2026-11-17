import type { NextRequest } from 'next/server';

import { queueEntryActionHandler } from '@/modules/queue-entries/queue-board';

// POST /api/v1/queue-entries/{queueEntryId}/actions/{call|start|complete|no_show|cancel}
export async function POST(req: NextRequest, { params }: { params: Promise<{ queueEntryId: string; action: string }> }) {
  const { queueEntryId, action } = await params;
  return queueEntryActionHandler(req, { entryId: queueEntryId, action });
}
