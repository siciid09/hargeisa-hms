import { NextRequest } from 'next/server';

import {
  createImagingOrderHandler,
  searchImagingOrdersHandler,
} from '@/modules/imaging-orders/imaging-order.controller';

export async function POST(
  req: NextRequest
) {
  return createImagingOrderHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchImagingOrdersHandler(
    req
  );
}