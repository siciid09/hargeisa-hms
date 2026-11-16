import { NextRequest } from 'next/server';
import { createHousekeepingTaskHandler, listHousekeepingTasksHandler } from '@/modules/housekeeping/housekeeping.controller';

export async function GET(req: NextRequest) {
  return listHousekeepingTasksHandler(req);
}

export async function POST(req: NextRequest) {
  return createHousekeepingTaskHandler(req);
}
