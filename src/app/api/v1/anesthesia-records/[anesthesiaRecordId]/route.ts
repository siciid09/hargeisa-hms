import { NextRequest } from 'next/server';

import {
  getAnesthesiaRecordHandler,
  updateAnesthesiaRecordHandler,
} from '@/modules/anesthesia-records/anesthesia-record.controller';

interface RouteContext {
  params: Promise<{
    anesthesiaRecordId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    anesthesiaRecordId,
  } = await context.params;

  return getAnesthesiaRecordHandler(
    req,
    anesthesiaRecordId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    anesthesiaRecordId,
  } = await context.params;

  return updateAnesthesiaRecordHandler(
    req,
    anesthesiaRecordId
  );
}