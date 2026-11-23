import type { NextRequest } from 'next/server';
import { markBedCleanHandler } from '@/modules/beds/bed-cleaning';

// POST /api/v1/beds/{bedId}/mark-clean - housekeeping finished; the bed is available again (M6).
export async function POST(req: NextRequest, { params }: { params: Promise<{ bedId: string }> }) {
  const { bedId } = await params;
  return markBedCleanHandler(req, bedId);
}
