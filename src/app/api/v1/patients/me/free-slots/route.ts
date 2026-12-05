import type { NextRequest } from 'next/server';
import { myFreeSlotsHandler } from '@/modules/patient-portal/patient-portal';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return myFreeSlotsHandler(req);
}
