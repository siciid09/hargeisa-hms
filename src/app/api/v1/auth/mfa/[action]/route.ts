import type { NextRequest } from 'next/server';

import { mfaActionHandler } from '@/modules/mfa/mfa.controller';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ action: string }> };

// POST /api/v1/auth/mfa/{setup|confirm|backup-code|turn-off}
export async function POST(req: NextRequest, { params }: Ctx) {
  const { action } = await params;
  return mfaActionHandler(req, action);
}
