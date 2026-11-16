import { NextRequest } from 'next/server';

import {
  createMedicationRequestHandler,
  searchMedicationRequestsHandler,
} from '@/modules/medication-requests/medication-request.controller';

export async function POST(
  req: NextRequest
) {
  return createMedicationRequestHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchMedicationRequestsHandler(
    req
  );
}