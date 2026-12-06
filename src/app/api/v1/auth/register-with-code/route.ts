import type { NextRequest } from 'next/server';

import { optionsHandler } from '@/modules/auth/auth.controller';
import { signUpWithCodeHandler } from '@/modules/patient-portal/patient-app-signup';

export const dynamic = 'force-dynamic';

// Patient app sign-up: only with a valid, unused reception code (public sign-up stays off).
export async function POST(req: NextRequest) {
  return signUpWithCodeHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}
