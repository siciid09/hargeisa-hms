import { NextRequest } from 'next/server';

import {
  getProfileHandler,
  optionsHandler,
  updateProfileHandler,
} from '@/modules/profile/profile.controller';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return getProfileHandler(req);
}

export async function PATCH(req: NextRequest) {
  return updateProfileHandler(req);
}

export async function OPTIONS() {
  return optionsHandler();
}
