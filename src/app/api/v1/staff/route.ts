/**
 * src/app/api/v1/staff/route.ts
 * Next.js App Router endpoints for collection-level Staff operations.
 */

import { NextRequest } from 'next/server';
import { createStaffHandler, searchStaffHandler } from '@/modules/staff/staff.controller';

export async function GET(req: NextRequest) {
  return searchStaffHandler(req);
}

export async function POST(req: NextRequest) {
  return createStaffHandler(req);
}