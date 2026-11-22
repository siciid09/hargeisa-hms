import type { NextRequest } from 'next/server';

import { consentHandler } from '@/modules/blood-donor-messages/blood-donor-messages';

// Record or withdraw the donor's SMS contact consent.
export async function POST(req: NextRequest, { params }: { params: Promise<{ bloodDonorId: string }> }) {
  return consentHandler(req, (await params).bloodDonorId);
}
