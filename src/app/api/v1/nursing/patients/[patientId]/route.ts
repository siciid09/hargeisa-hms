import type { NextRequest } from 'next/server';
import { getNursingPatientHistory } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest, context: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await context.params;
  return getNursingPatientHistory(request, patientId);
}
