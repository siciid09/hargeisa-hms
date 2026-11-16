import { NextRequest } from 'next/server';
import { getStaffActivityHandler } from '@/modules/staff/staff.controller';

export async function GET(req: NextRequest, { params }: { params: Promise<{ staffId: string }> }) {
  const { staffId } = await params;
  return getStaffActivityHandler(req, { staffId });
}
