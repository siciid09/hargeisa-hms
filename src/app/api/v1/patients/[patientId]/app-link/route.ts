import type { NextRequest } from 'next/server';
import { getAppLinkHandler } from '@/modules/patient-portal/patient-app-link';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, context: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await context.params;
  return getAppLinkHandler(req, patientId);
}
