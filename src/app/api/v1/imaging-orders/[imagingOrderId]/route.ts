import { NextRequest } from 'next/server';

import {
  cancelImagingOrderHandler,
  getImagingOrderHandler,
  updateImagingOrderHandler,
} from '@/modules/imaging-orders/imaging-order.controller';

interface RouteContext {
  params: Promise<{
    imagingOrderId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingOrderId,
  } = await context.params;

  return getImagingOrderHandler(
    req,
    imagingOrderId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingOrderId,
  } = await context.params;

  return updateImagingOrderHandler(
    req,
    imagingOrderId
  );
}

/**
 * POST /api/v1/imaging-orders/[imagingOrderId]
 *
 * Used for cancellation because an imaging order is
 * a clinical record and should not be physically deleted.
 */
export async function POST(
  req: NextRequest,
  context: RouteContext
) {
  const {
    imagingOrderId,
  } = await context.params;

  return cancelImagingOrderHandler(
    req,
    imagingOrderId
  );
}