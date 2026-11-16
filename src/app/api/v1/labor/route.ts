import { NextRequest } from 'next/server';

import {
  createLaborHandler,
  searchLaborHandler,
} from '@/modules/labor/labor.controller';

export async function POST(
  req: NextRequest
) {
  return createLaborHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchLaborHandler(
    req
  );
}
