import type { NextRequest } from 'next/server';

import { serviceRequestOverviewHandler } from '@/modules/service-requests/service-request-overview';

// Central read-only overview of all service requests; departments keep their own queues.
export async function GET(req: NextRequest) {
  return serviceRequestOverviewHandler(req);
}
