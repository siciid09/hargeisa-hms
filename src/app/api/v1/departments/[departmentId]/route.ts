import { NextRequest } from 'next/server';

import {
  getDepartmentHandler,
  updateDepartmentHandler,
} from '@/modules/departments/department.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      departmentId: string;
    }>;
  }
) {
  const {
    departmentId,
  } = await params;

  return getDepartmentHandler(
    req,
    {
      departmentId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      departmentId: string;
    }>;
  }
) {
  const {
    departmentId,
  } = await params;

  return updateDepartmentHandler(
    req,
    {
      departmentId,
    }
  );
}