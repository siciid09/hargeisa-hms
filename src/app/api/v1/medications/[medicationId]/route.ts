import { NextRequest } from 'next/server';

import {
  getMedicationHandler,
  updateMedicationHandler,
} from '@/modules/medications/medication.controller';

interface RouteContext {
  params: Promise<{
    medicationId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationId,
  } = await context.params;

  return getMedicationHandler(
    req,
    medicationId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationId,
  } = await context.params;

  return updateMedicationHandler(
    req,
    medicationId
  );
}