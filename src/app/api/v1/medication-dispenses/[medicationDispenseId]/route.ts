import { NextRequest } from 'next/server';

import {
  deleteMedicationDispenseHandler,
  getMedicationDispenseHandler,
  updateMedicationDispenseHandler,
} from '@/modules/medication-dispenses/medication-dispense.controller';

interface RouteContext {
  params: Promise<{
    medicationDispenseId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationDispenseId,
  } = await context.params;

  return getMedicationDispenseHandler(
    req,
    medicationDispenseId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationDispenseId,
  } = await context.params;

  return updateMedicationDispenseHandler(
    req,
    medicationDispenseId
  );
}

export async function DELETE(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationDispenseId,
  } = await context.params;

  return deleteMedicationDispenseHandler(
    req,
    medicationDispenseId
  );
}