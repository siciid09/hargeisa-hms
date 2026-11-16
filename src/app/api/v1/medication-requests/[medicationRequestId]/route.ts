import { NextRequest } from 'next/server';

import {
  getMedicationRequestHandler,
  transitionMedicationRequestHandler,
  updateMedicationRequestHandler,
} from '@/modules/medication-requests/medication-request.controller';

interface RouteContext {
  params: Promise<{
    medicationRequestId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationRequestId,
  } = await context.params;

  return getMedicationRequestHandler(
    req,
    medicationRequestId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationRequestId,
  } = await context.params;

  return updateMedicationRequestHandler(
    req,
    medicationRequestId
  );
}

export async function POST(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationRequestId,
  } = await context.params;

  return transitionMedicationRequestHandler(
    req,
    medicationRequestId
  );
}
