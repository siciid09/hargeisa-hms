import { NextRequest } from 'next/server';

import {
  getBedAssignmentHandler,
  updateBedAssignmentHandler,
  deleteBedAssignmentHandler,
} from '@/modules/bed-assignments/bed-assignment.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      bedAssignmentId: string;
    }>;
  }
) {
  const {
    bedAssignmentId,
  } = await params;

  return getBedAssignmentHandler(
    req,
    {
      bedAssignmentId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      bedAssignmentId: string;
    }>;
  }
) {
  const {
    bedAssignmentId,
  } = await params;

  return updateBedAssignmentHandler(
    req,
    {
      bedAssignmentId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      bedAssignmentId: string;
    }>;
  }
) {
  const {
    bedAssignmentId,
  } = await params;

  return deleteBedAssignmentHandler(
    req,
    {
      bedAssignmentId,
    }
  );
}