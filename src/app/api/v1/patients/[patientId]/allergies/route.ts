import { NextRequest } from 'next/server';

import {
  createAllergyHandler,
  searchAllergiesHandler,
} from '@/modules/allergies/allergy.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      patientId: string;
    }>;
  }
) {
  const {
    patientId,
  } = await params;

  return searchAllergiesHandler(
    req,
    patientId
  );
}

export async function POST(
  req: NextRequest
) {
  return createAllergyHandler(
    req
  );
}