import type { NextRequest } from 'next/server';

import { handoverInboxHandler } from '@/modules/clinical-handovers/clinical-handover-inbox';

// Handover inbox for the signed-in staff member (box=to_me|from_me|unacknowledged|all).
export async function GET(req: NextRequest) {
  return handoverInboxHandler(req);
}
