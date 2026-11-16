import { NextRequest } from 'next/server';
import { getSupportOptions } from '@/modules/support/support.controller';

export function GET(request: NextRequest) {
  return getSupportOptions(request);
}
