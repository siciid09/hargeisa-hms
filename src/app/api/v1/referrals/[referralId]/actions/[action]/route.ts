import { NextRequest } from 'next/server';

import { referralActionHandler } from '@/modules/referrals/referral.controller';

// POST /api/v1/referrals/{referralId}/actions/{accept|decline|complete|cancel}
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ referralId: string; action: string }> }
) {
  const { referralId, action } = await params;
  return referralActionHandler(req, { referralId, action });
}
