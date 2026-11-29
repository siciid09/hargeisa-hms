import type { NextRequest } from 'next/server';

import { accountActionHandler, accountHistoryHandler } from '@/modules/users/user-account-admin';

type Ctx = { params: Promise<{ userId: string; action: string }> };

// GET  /api/v1/users/{userId}/account/{history|profile}
export async function GET(req: NextRequest, { params }: Ctx) {
  const { userId, action } = await params;
  return accountHistoryHandler(req, { userId, action });
}

// POST /api/v1/users/{userId}/account/{profile|suspend|reactivate|temporary-password|mfa-reset}
export async function POST(req: NextRequest, { params }: Ctx) {
  const { userId, action } = await params;
  return accountActionHandler(req, { userId, action });
}
