import { NextRequest } from 'next/server';
import { getAuditActivityHandler } from '@/modules/audit/audit.controller';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return getAuditActivityHandler(req);
}
