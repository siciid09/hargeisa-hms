import { NextRequest } from 'next/server';

import {
  getAllergyHandler,
  updateAllergyHandler,
  deleteAllergyHandler,
} from '@/modules/allergies/allergy.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      allergyId: string;
    }>;
  }
) {
  const {
    allergyId,
  } = await params;

  return getAllergyHandler(
    req,
    {
      allergyId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      allergyId: string;
    }>;
  }
) {
  const {
    allergyId,
  } = await params;

  return updateAllergyHandler(
    req,
    {
      allergyId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      allergyId: string;
    }>;
  }
) {
  const {
    allergyId,
  } = await params;

  return deleteAllergyHandler(
    req,
    {
      allergyId,
    }
  );
}