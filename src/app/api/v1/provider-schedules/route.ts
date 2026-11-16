import { NextRequest } from 'next/server';

import {
  createProviderScheduleHandler,
  searchProviderSchedulesHandler,
} from '@/modules/provider-schedules/provider-schedule.controller';

export async function GET(
  req: NextRequest
) {
  return searchProviderSchedulesHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createProviderScheduleHandler(
    req
  );
}