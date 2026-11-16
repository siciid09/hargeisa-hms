import { NextRequest } from 'next/server';

import {
  getDeliveryHandler,
  updateDeliveryHandler,
} from '@/modules/deliveries/delivery.controller';

interface RouteContext {
  params: Promise<{
    deliveryId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    deliveryId,
  } = await context.params;

  return getDeliveryHandler(
    req,
    deliveryId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    deliveryId,
  } = await context.params;

  return updateDeliveryHandler(
    req,
    deliveryId
  );
}
