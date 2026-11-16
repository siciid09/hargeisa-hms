import { NextRequest } from 'next/server';

import {
  deleteClinicalHandoverHandler,
  getClinicalHandoverHandler,
  updateClinicalHandoverHandler,
} from '@/modules/clinical-handovers/clinical-handover.controller';

interface RouteContext {
  params: Promise<{
    clinicalHandoverId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const { clinicalHandoverId } =
    await context.params;

  return getClinicalHandoverHandler(
    req,
    clinicalHandoverId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const { clinicalHandoverId } =
    await context.params;

  return updateClinicalHandoverHandler(
    req,
    clinicalHandoverId
  );
}

export async function DELETE(
  req: NextRequest,
  context: RouteContext
) {
  const { clinicalHandoverId } =
    await context.params;

  return deleteClinicalHandoverHandler(
    req,
    clinicalHandoverId
  );
}