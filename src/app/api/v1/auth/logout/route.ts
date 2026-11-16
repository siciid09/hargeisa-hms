import { NextRequest } from 'next/server';

import {
  logoutHandler,
  optionsHandler,
} from '@/modules/auth/auth.controller';

export const dynamic =
  'force-dynamic';

export async function POST(
  req: NextRequest
) {
  return logoutHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}