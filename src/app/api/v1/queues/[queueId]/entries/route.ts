import { NextRequest } from 'next/server';

import {
  createQueueEntryHandler,
  searchQueueEntriesHandler,
} from '@/modules/queue-entries/queue-entry.controller';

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

  return searchQueueEntriesHandler(
    req,
    {
      queueId,
    }
  );
}

export async function POST(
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

  return createQueueEntryHandler(
    req,
    {
      queueId,
    }
  );
}