import { NextRequest } from 'next/server';

import {
  createTransferHandoverHandler,
  searchTransferHandoversHandler,
} from '@/modules/transfer-handovers/transfer-handover.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      transferId: string;
    }>;
  }
) {
  const {
    transferId,
  } = await params;

  return searchTransferHandoversHandler(
    req,
    transferId
  );
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ transferId: string }> }
) {
  const { transferId } = await params;
  return createTransferHandoverHandler(
    req,
    transferId
  );
}
