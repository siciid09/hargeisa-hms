import type { NextRequest } from 'next/server';

import { procedureActionHandler } from '@/modules/procedures/procedure-queue';

// POST /api/v1/procedures/{procedureId}/actions/{start|complete|cancel|mark_error}
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ procedureId: string; action: string }> }
) {
  const { procedureId, action } = await params;
  return procedureActionHandler(req, { procedureId, action });
}
