import { NextRequest } from 'next/server';

import {
  createAnesthesiaRecordHandler,
  searchAnesthesiaRecordsHandler,
} from '@/modules/anesthesia-records/anesthesia-record.controller';

export async function POST(
  req: NextRequest
) {
  return createAnesthesiaRecordHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchAnesthesiaRecordsHandler(
    req
  );
}