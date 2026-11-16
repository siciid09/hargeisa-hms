import { NextRequest } from 'next/server';

import {
  getPatientTransferHandler,
  updatePatientTransferHandler,
  deletePatientTransferHandler,
} from '@/modules/patient-transfers/patient-transfer.controller';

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

  return getPatientTransferHandler(
    req,
    {
      transferId,
    }
  );
}

export async function PATCH(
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

  return updatePatientTransferHandler(
    req,
    {
      transferId,
    }
  );
}

export async function DELETE(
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

  return deletePatientTransferHandler(
    req,
    {
      transferId,
    }
  );
}