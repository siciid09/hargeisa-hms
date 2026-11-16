import { NextRequest } from 'next/server';

import * as controller from '@/modules/care-plans/care-plan.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      carePlanId: string;
    }>;
  }
) {
  const { carePlanId } = await params;

  return controller.getCarePlanHandler(
    req,
    { carePlanId }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      carePlanId: string;
    }>;
  }
) {
  const { carePlanId } = await params;

  return controller.updateCarePlanHandler(
    req,
    { carePlanId }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      carePlanId: string;
    }>;
  }
) {
  const { carePlanId } = await params;

  return controller.deleteCarePlanHandler(
    req,
    { carePlanId }
  );
}