import { NextRequest } from 'next/server';

import {
  getMedicationAdministrationHandler,
  updateMedicationAdministrationHandler,
} from '@/modules/medication-administrations/medication-administration.controller';

interface RouteContext {
  params: Promise<{
    medicationAdministrationId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationAdministrationId,
  } = await context.params;

  return getMedicationAdministrationHandler(
    req,
    medicationAdministrationId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    medicationAdministrationId,
  } = await context.params;

  return updateMedicationAdministrationHandler(
    req,
    medicationAdministrationId
  );
}