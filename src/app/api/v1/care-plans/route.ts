import type { NextRequest } from 'next/server';

import { carePlanQueueHandler } from '@/modules/care-plans/care-plan-queue';

// Organization-wide care-plan work queue. Create plans through
// POST /api/v1/nursing/care-plans; change status through the Nursing actions.
export async function GET(req: NextRequest) {
  return carePlanQueueHandler(req);
}
