import { NextRequest } from 'next/server';

import {
  updateDepartmentAssignmentHandler,
} from '@/modules/staff/staff.controller';

/**
 * PATCH /api/v1/staff/:staffId/departments/:assignmentId
 *
 * Updates an existing department assignment.
 */
export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      staffId: string;
      assignmentId: string;
    }>;
  }
) {
  const { staffId, assignmentId } = await params;

  return updateDepartmentAssignmentHandler(req, {
    staffId,
    assignmentId,
  });
}