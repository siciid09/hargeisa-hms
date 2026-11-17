import type { NextRequest } from 'next/server';

import { withdrawConsentHandler } from '@/modules/consents/consents';

// POST /api/v1/consents/{consentId}/actions/withdraw
export async function POST(req: NextRequest, { params }: { params: Promise<{ consentId: string; action: string }> }) {
  const { consentId, action } = await params;
  return withdrawConsentHandler(req, { consentId, action });
}
