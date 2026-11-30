import type { NextRequest } from 'next/server';

import { queueEntryPrescriptionsHandler } from '@/modules/queue-entries/queue-board';

// GET /api/v1/queue-entries/{queueEntryId}/prescriptions: how many were written / dispensed this visit
export async function GET(req: NextRequest, { params }: { params: Promise<{ queueEntryId: string }> }) {
  return queueEntryPrescriptionsHandler(req, (await params).queueEntryId);
}
