import { NextRequest } from 'next/server';
import { getSupportAssignees } from '@/modules/support/support.controller';

export function GET(request: NextRequest) {
  return getSupportAssignees(request);
}
