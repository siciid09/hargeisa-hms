import type { NextRequest } from 'next/server';
import { postNursingFluidCorrection } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ entryId: string }> }) {
  const { entryId } = await context.params;
  return postNursingFluidCorrection(request, entryId);
}
