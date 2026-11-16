import { NextRequest } from 'next/server';

import {
  getProviderScheduleHandler,
  updateProviderScheduleHandler,
} from '@/modules/provider-schedules/provider-schedule.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      scheduleId: string;
    }>;
  }
) {
  const {
    scheduleId,
  } = await params;

  return getProviderScheduleHandler(
    req,
    {
      scheduleId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      scheduleId: string;
    }>;
  }
) {
  const {
    scheduleId,
  } = await params;

  return updateProviderScheduleHandler(
    req,
    {
      scheduleId,
    }
  );
}