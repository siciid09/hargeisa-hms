import type { NextRequest } from 'next/server';
import { ambulanceHandoverAcknowledgeHandler } from '@/modules/ambulance/ambulance.controller';

type RouteParams = { params: Promise<{ tripId: string; handoverId: string }> };

export async function POST(req: NextRequest, context: RouteParams) {
  const params = await context.params;
  return ambulanceHandoverAcknowledgeHandler(req, params.tripId, params.handoverId);
}
