import { NextRequest } from 'next/server';

import {
  createMedicationHandler,
  searchMedicationsHandler,
} from '@/modules/medications/medication.controller';

export async function POST(
  req: NextRequest
) {
  return createMedicationHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchMedicationsHandler(
    req
  );
}