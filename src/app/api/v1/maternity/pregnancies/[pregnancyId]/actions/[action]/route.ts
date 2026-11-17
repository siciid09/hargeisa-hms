import type { NextRequest } from 'next/server';

import { pregnancyActionHandler } from '@/modules/maternity/maternity';

// POST /api/v1/maternity/pregnancies/{id}/actions/{antenatal_visit|admit_labour|labour_progress|record_delivery|postnatal_check|discharge|close}
export async function POST(req: NextRequest, { params }: { params: Promise<{ pregnancyId: string; action: string }> }) {
  const { pregnancyId, action } = await params;
  return pregnancyActionHandler(req, { pregnancyId, action });
}
