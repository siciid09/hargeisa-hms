import { NextRequest } from 'next/server';

import {
  createMedicationAdministrationHandler,
  searchMedicationAdministrationsHandler,
} from '@/modules/medication-administrations/medication-administration.controller';

export async function POST(
  req: NextRequest
) {
  return createMedicationAdministrationHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchMedicationAdministrationsHandler(
    req
  );
}