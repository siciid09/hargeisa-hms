import { NextRequest } from 'next/server';

import {
  addDepartmentAssignmentHandler,
  getDepartmentAssignmentsHandler,
} from '@/modules/staff/staff.controller';

/**
 * GET /api/v1/staff/:staffId/departments
 *
 * Returns all department assignments for a staff member.
 */
export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{ staffId: string }>;
  }
) {
  const { staffId } = await params;

  return getDepartmentAssignmentsHandler(req, {
    staffId,
  });
}

/**
 * POST /api/v1/staff/:staffId/departments
 *
 * Creates a new department assignment for a staff member.
 */
export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{ staffId: string }>;
  }
) {
  const { staffId } = await params;

  return addDepartmentAssignmentHandler(req, {
    staffId,
  });
}