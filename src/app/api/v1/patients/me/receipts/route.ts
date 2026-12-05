import type { NextRequest } from 'next/server';
import { myReceiptsHandler } from '@/modules/patient-portal/patient-portal';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return myReceiptsHandler(req);
}
