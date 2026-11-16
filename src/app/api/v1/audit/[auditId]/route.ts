import { NextRequest } from 'next/server';
import { getAuditEventHandler } from '@/modules/audit/audit.controller';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ auditId: string }> }) {
  const { auditId } = await params;
  return getAuditEventHandler(req, auditId);
}
