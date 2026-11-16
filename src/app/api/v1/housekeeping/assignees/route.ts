import { NextRequest } from 'next/server';
import { housekeepingAssigneesHandler } from '@/modules/housekeeping/housekeeping.controller';

export async function GET(req: NextRequest) {
  return housekeepingAssigneesHandler(req);
}
