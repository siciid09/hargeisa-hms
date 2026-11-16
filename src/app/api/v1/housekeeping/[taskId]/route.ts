import { NextRequest } from 'next/server';
import { getHousekeepingTaskHandler } from '@/modules/housekeeping/housekeeping.controller';

export async function GET(req: NextRequest, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  return getHousekeepingTaskHandler(req, taskId);
}
