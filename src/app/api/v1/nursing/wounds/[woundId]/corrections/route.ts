import type { NextRequest } from 'next/server';
import { postNursingWoundCorrection } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ woundId: string }> }) {
  const { woundId } = await context.params;
  return postNursingWoundCorrection(request, woundId);
}
