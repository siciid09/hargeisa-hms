import { NextRequest } from 'next/server';

import {
  getIcuMonitoringHandler,
  updateIcuMonitoringHandler,
} from '@/modules/icu-monitoring/icu-monitoring.controller';

interface RouteContext {
  params: Promise<{
    icuMonitoringId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuMonitoringId,
  } = await context.params;

  return getIcuMonitoringHandler(
    req,
    icuMonitoringId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    icuMonitoringId,
  } = await context.params;

  return updateIcuMonitoringHandler(
    req,
    icuMonitoringId
  );
}