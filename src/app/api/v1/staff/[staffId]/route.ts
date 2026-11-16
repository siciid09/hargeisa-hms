/**
 * src/app/api/v1/staff/[staffId]/route.ts
 * Next.js App Router endpoints for single-resource Staff operations.
 * Uses Next.js 16 dynamic async params.
 */

import { NextRequest } from 'next/server';
import { getStaffHandler, updateStaffHandler } from '@/modules/staff/staff.controller';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ staffId: string }> }
) {
  const resolvedParams = await params;
  return getStaffHandler(req, { staffId: resolvedParams.staffId });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ staffId: string }> }
) {
  const resolvedParams = await params;
  return updateStaffHandler(req, { staffId: resolvedParams.staffId });
}