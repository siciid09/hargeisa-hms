import { NextRequest } from 'next/server';
import { getDashboardSummaryHandler } from '@/modules/dashboard/dashboard.controller';

export async function GET(req: NextRequest) {
  return getDashboardSummaryHandler(req);
}
