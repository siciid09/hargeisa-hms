import type { NextRequest } from 'next/server';
import { postNursingMedicationCorrection } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ administrationId: string }> }) {
  const { administrationId } = await context.params;
  return postNursingMedicationCorrection(request, administrationId);
}
