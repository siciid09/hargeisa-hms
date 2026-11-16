import type { NextRequest } from 'next/server';
import { postNursingTaskAction } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await context.params;
  return postNursingTaskAction(request, taskId);
}
