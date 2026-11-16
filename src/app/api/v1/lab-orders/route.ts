import { NextRequest } from 'next/server';

import {
  createLabOrderHandler,
  searchLabOrdersHandler,
} from '@/modules/lab-orders/lab-order.controller';

export async function POST(
  req: NextRequest
) {
  return createLabOrderHandler(req);
}

export async function GET(
  req: NextRequest
) {
  return searchLabOrdersHandler(req);
}