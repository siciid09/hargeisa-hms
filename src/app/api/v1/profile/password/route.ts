import { NextRequest } from 'next/server';

import {
  changePasswordHandler,
  optionsHandler,
} from '@/modules/profile/profile.controller';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return changePasswordHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}
