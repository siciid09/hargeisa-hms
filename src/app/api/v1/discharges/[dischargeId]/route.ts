import { NextRequest } from 'next/server';

import {
  getDischargeHandler,
  updateDischargeHandler,
  deleteDischargeHandler,
} from '@/modules/discharges/discharge.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      dischargeId: string;
    }>;
  }
) {
  const {
    dischargeId,
  } = await params;

  return getDischargeHandler(
    req,
    {
      dischargeId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      dischargeId: string;
    }>;
  }
) {
  const {
    dischargeId,
  } = await params;

  return updateDischargeHandler(
    req,
    {
      dischargeId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      dischargeId: string;
    }>;
  }
) {
  const {
    dischargeId,
  } = await params;

  return deleteDischargeHandler(
    req,
    {
      dischargeId,
    }
  );
}