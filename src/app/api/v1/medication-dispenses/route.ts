import { NextRequest } from 'next/server';

import {
  createMedicationDispenseHandler,
  searchMedicationDispensesHandler,
} from '@/modules/medication-dispenses/medication-dispense.controller';

export async function POST(
  req: NextRequest
) {
  return createMedicationDispenseHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchMedicationDispensesHandler(
    req
  );
}