import { NextRequest } from 'next/server';

import {
  createIcuMonitoringHandler,
  searchIcuMonitoringHandler,
} from '@/modules/icu-monitoring/icu-monitoring.controller';

export async function POST(
  req: NextRequest
) {
  return createIcuMonitoringHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchIcuMonitoringHandler(
    req
  );
}