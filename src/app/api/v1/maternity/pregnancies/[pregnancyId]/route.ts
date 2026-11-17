import type { NextRequest } from 'next/server';

import { getPregnancyHandler } from '@/modules/maternity/maternity';

export async function GET(req: NextRequest, { params }: { params: Promise<{ pregnancyId: string }> }) {
  const { pregnancyId } = await params;
  return getPregnancyHandler(req, { pregnancyId });
}
