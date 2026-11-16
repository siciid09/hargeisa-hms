import { NextRequest } from 'next/server';
import { housekeepingTaskActionHandler } from '@/modules/housekeeping/housekeeping.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  return housekeepingTaskActionHandler(req, taskId, 'schedule');
}
