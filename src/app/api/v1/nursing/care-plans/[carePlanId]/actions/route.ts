import type { NextRequest } from 'next/server';
import { postNursingCarePlanAction } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ carePlanId: string }> }) {
  const { carePlanId } = await context.params;
  return postNursingCarePlanAction(request, carePlanId);
}
