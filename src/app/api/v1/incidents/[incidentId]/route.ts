import type { NextRequest } from 'next/server';

import { getIncidentHandler } from '@/modules/incidents/incidents';

export async function GET(req: NextRequest, { params }: { params: Promise<{ incidentId: string }> }) {
  const { incidentId } = await params;
  return getIncidentHandler(req, { incidentId });
}
