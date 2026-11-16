import { NextRequest } from 'next/server';

import {
  createQueueHandler,
  searchQueuesHandler,
} from '@/modules/queues/queue.controller';

export async function GET(
  req: NextRequest
) {
  return searchQueuesHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createQueueHandler(
    req
  );
}