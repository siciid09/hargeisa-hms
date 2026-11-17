import type { NextRequest } from 'next/server';

import { sessionActionHandler } from '@/modules/surgery/surgery';

// POST /api/v1/surgery/sessions/{id}/actions/{sign_in|time_out|sign_out|start_recovery|discharge_recovery|cancel}
export async function POST(req: NextRequest, { params }: { params: Promise<{ sessionId: string; action: string }> }) {
  const { sessionId, action } = await params;
  return sessionActionHandler(req, { sessionId, action });
}
