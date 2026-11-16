import { NextRequest } from 'next/server';

import {
  createNursingTaskHandler,
  searchNursingTasksHandler,
} from '@/modules/nursing-tasks/nursing-task.controller';

export async function POST(req: NextRequest) {
  return createNursingTaskHandler(req);
}

export async function GET(req: NextRequest) {
  return searchNursingTasksHandler(req);
}