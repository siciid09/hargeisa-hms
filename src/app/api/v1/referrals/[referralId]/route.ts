import { NextRequest } from 'next/server';

import {
  getReferralHandler,
  updateReferralHandler,
  deleteReferralHandler,
} from '@/modules/referrals/referral.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      referralId: string;
    }>;
  }
) {
  const {
    referralId,
  } = await params;

  return getReferralHandler(
    req,
    {
      referralId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      referralId: string;
    }>;
  }
) {
  const {
    referralId,
  } = await params;

  return updateReferralHandler(
    req,
    {
      referralId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      referralId: string;
    }>;
  }
) {
  const {
    referralId,
  } = await params;

  return deleteReferralHandler(
    req,
    {
      referralId,
    }
  );
}