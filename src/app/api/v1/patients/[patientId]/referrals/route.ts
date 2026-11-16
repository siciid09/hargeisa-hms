import { NextRequest } from 'next/server';

import {
  createReferralHandler,
  searchReferralsHandler,
} from '@/modules/referrals/referral.controller';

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

  return searchReferralsHandler(
    req,
    patientId
  );
}

export async function POST(
  req: NextRequest
) {
  return createReferralHandler(
    req
  );
}