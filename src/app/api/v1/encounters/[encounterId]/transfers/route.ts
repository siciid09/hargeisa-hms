import { NextRequest } from 'next/server';

import {
  createPatientTransferHandler,
  searchPatientTransfersHandler,
} from '@/modules/patient-transfers/patient-transfer.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      encounterId: string;
    }>;
  }
) {
  const {
    encounterId,
  } = await params;

  return searchPatientTransfersHandler(
    req,
    encounterId
  );
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ encounterId: string }> }
) {
  const { encounterId } = await params;
  return createPatientTransferHandler(
    req,
    encounterId
  );
}
