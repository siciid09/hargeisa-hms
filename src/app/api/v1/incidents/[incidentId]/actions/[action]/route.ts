import type { NextRequest } from 'next/server';

import { incidentActionHandler } from '@/modules/incidents/incidents';

// POST /api/v1/incidents/{id}/actions/{assign|resolve|department_review|quality_review|return|close}
export async function POST(req: NextRequest, { params }: { params: Promise<{ incidentId: string; action: string }> }) {
  const { incidentId, action } = await params;
  return incidentActionHandler(req, { incidentId, action });
}
