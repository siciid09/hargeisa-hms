import { NextRequest } from 'next/server';

import {
  optionsHandler,
  registerHandler,
} from '@/modules/auth/auth.controller';

export const dynamic =
  'force-dynamic';

export async function POST(
  req: NextRequest
) {
  return registerHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}