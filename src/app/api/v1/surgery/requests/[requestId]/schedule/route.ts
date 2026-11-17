import type { NextRequest } from 'next/server';

import { scheduleSurgeryHandler } from '@/modules/surgery/surgery';

export async function POST(req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await params;
  return scheduleSurgeryHandler(req, { requestId });
}
