import { NextRequest } from 'next/server';
import { meHandler } from '@/modules/auth/auth.controller';

export async function GET(req: NextRequest) {
  return meHandler(req);
}
