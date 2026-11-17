import type { NextRequest } from 'next/server';

import { onboardStaffLoginHandler } from '@/modules/staff/staff-onboarding';

// Admin only: create a login with a temporary password, link it to the staff record, assign roles.
export async function POST(req: NextRequest, { params }: { params: Promise<{ staffId: string }> }) {
  const { staffId } = await params;
  return onboardStaffLoginHandler(req, { staffId });
}
