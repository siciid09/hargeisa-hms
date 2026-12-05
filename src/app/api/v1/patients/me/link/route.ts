import type { NextRequest } from 'next/server';
import { linkWithCodeHandler } from '@/modules/patient-portal/patient-app-link';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return linkWithCodeHandler(req);
}
