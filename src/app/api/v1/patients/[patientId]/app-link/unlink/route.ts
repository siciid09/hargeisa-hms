import type { NextRequest } from 'next/server';
import { unlinkAppHandler } from '@/modules/patient-portal/patient-app-link';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await context.params;
  return unlinkAppHandler(req, patientId);
}
