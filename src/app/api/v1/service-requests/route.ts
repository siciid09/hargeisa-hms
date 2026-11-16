import { NextRequest } from 'next/server';

import {
  createServiceRequestHandler,
  searchServiceRequestsHandler,
} from '@/modules/service-requests/service-request.controller';

export async function GET(
  req: NextRequest
) {
  return searchServiceRequestsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createServiceRequestHandler(
    req
  );
}