import { NextRequest } from 'next/server';

import {
  createDeliveryHandler,
  searchDeliveryHandler,
} from '@/modules/deliveries/delivery.controller';

export async function POST(
  req: NextRequest
) {
  return createDeliveryHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchDeliveryHandler(
    req
  );
}
