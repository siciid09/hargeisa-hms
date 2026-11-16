import { NextRequest } from 'next/server';

import {
  getQueueEntryHandler,
  updateQueueEntryHandler,
} from '@/modules/queue-entries/queue-entry.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      queueEntryId: string;
    }>;
  }
) {
  const {
    queueEntryId,
  } = await params;

  return getQueueEntryHandler(
    req,
    {
      queueEntryId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      queueEntryId: string;
    }>;
  }
) {
  const {
    queueEntryId,
  } = await params;

  return updateQueueEntryHandler(
    req,
    {
      queueEntryId,
    }
  );
}