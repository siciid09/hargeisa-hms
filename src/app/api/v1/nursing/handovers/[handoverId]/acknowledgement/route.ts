import type { NextRequest } from 'next/server';
import { postNursingHandoverAcknowledgement } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ handoverId: string }> }) {
  const { handoverId } = await context.params;
  return postNursingHandoverAcknowledgement(request, handoverId);
}
