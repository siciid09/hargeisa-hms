import { NextRequest } from 'next/server';
import { housekeepingOptionsHandler } from '@/modules/housekeeping/housekeeping.controller';

export async function GET(req: NextRequest) {
  return housekeepingOptionsHandler(req);
}
