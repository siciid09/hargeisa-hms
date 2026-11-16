import { NextRequest } from 'next/server';

import {
  createBedAssignmentHandler,
  searchBedAssignmentsHandler,
} from '@/modules/bed-assignments/bed-assignment.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      admissionId: string;
    }>;
  }
) {
  const {
    admissionId,
  } = await params;

  return searchBedAssignmentsHandler(
    req,
    admissionId
  );
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ admissionId: string }> }
) {
  const { admissionId } = await params;
  return createBedAssignmentHandler(req, admissionId);
}
