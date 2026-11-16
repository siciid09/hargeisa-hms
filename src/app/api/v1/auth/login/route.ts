import { NextRequest } from 'next/server';

import {
  loginHandler,
  optionsHandler,
} from '@/modules/auth/auth.controller';

export const dynamic =
  'force-dynamic';

export async function POST(
  req: NextRequest
) {
  return loginHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}