import { NextRequest } from 'next/server';

import {
  createReferralHandler,
  searchReferralsHandler,
} from '@/modules/referrals/referral.controller';

// Organization-wide referral list (work queue). Supports the same filters as the
// patient referral list plus status=open (requested or accepted).
export async function GET(req: NextRequest) {
  return searchReferralsHandler(req);
}

export async function POST(req: NextRequest) {
  return createReferralHandler(req);
}
