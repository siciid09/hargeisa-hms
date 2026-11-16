import type { NextRequest } from 'next/server';
import { postNursingObservationCorrection } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ observationId: string }> }) {
  const { observationId } = await context.params;
  return postNursingObservationCorrection(request, observationId);
}
