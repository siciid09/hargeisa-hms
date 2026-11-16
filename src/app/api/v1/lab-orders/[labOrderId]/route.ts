import { NextRequest } from 'next/server';

import {
  cancelLabOrderHandler,
  getLabOrderHandler,
  updateLabOrderHandler,
} from '@/modules/lab-orders/lab-order.controller';

interface RouteContext {
  params: Promise<{
    labOrderId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labOrderId,
  } = await context.params;

  return getLabOrderHandler(
    req,
    labOrderId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labOrderId,
  } = await context.params;

  return updateLabOrderHandler(
    req,
    labOrderId
  );
}

export async function POST(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labOrderId,
  } = await context.params;

  return cancelLabOrderHandler(
    req,
    labOrderId
  );
}