import { NextRequest } from 'next/server';

import {
  optionsHandler,
  refreshHandler,
} from '@/modules/auth/auth.controller';

export const dynamic =
  'force-dynamic';

export async function POST(
  req: NextRequest
) {
  return refreshHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}