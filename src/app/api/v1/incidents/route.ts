import type { NextRequest } from 'next/server';

import { listIncidentsHandler, reportIncidentHandler } from '@/modules/incidents/incidents';

// Report an incident (any staff with incidents.create) and list incidents
// (incidents.read sees all; reporters see their own).
export async function GET(req: NextRequest) {
  return listIncidentsHandler(req);
}

export async function POST(req: NextRequest) {
  return reportIncidentHandler(req);
}
