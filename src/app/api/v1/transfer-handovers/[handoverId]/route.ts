import { NextRequest } from 'next/server';

import {
  getTransferHandoverHandler,
  updateTransferHandoverHandler,
  deleteTransferHandoverHandler,
} from '@/modules/transfer-handovers/transfer-handover.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      handoverId: string;
    }>;
  }
) {
  const {
    handoverId,
  } = await params;

  return getTransferHandoverHandler(
    req,
    {
      handoverId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      handoverId: string;
    }>;
  }
) {
  const {
    handoverId,
  } = await params;

  return updateTransferHandoverHandler(
    req,
    {
      handoverId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      handoverId: string;
    }>;
  }
) {
  const {
    handoverId,
  } = await params;

  return deleteTransferHandoverHandler(
    req,
    {
      handoverId,
    }
  );
}