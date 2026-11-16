import { NextRequest } from 'next/server';

import {
  getQueueHandler,
  updateQueueHandler,
} from '@/modules/queues/queue.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      queueId: string;
    }>;
  }
) {
  const {
    queueId,
  } = await params;

  return getQueueHandler(
    req,
    {
      queueId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      queueId: string;
    }>;
  }
) {
  const {
    queueId,
  } = await params;

  return updateQueueHandler(
    req,
    {
      queueId,
    }
  );
}