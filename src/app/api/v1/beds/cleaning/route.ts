import type { NextRequest } from 'next/server';
import { listBedsToCleanHandler } from '@/modules/beds/bed-cleaning';

// GET /api/v1/beds/cleaning - beds that need cleaning before the next patient (M6).
export async function GET(req: NextRequest) {
  return listBedsToCleanHandler(req);
}
