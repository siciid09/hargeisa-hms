import { NextRequest } from 'next/server';

import {
  deleteNursingTaskHandler,
  getNursingTaskHandler,
  updateNursingTaskHandler,
} from '@/modules/nursing-tasks/nursing-task.controller';

interface RouteContext {
  params: Promise<{
    nursingTaskId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const { nursingTaskId } = await context.params;

  return getNursingTaskHandler(
    req,
    nursingTaskId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const { nursingTaskId } = await context.params;

  return updateNursingTaskHandler(
    req,
    nursingTaskId
  );
}

export async function DELETE(
  req: NextRequest,
  context: RouteContext
) {
  const { nursingTaskId } = await context.params;

  return deleteNursingTaskHandler(
    req,
    nursingTaskId
  );
}