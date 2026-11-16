import { NextRequest } from 'next/server';

import {
  createDepartmentHandler,
  searchDepartmentsHandler,
} from '@/modules/departments/department.controller';

export async function GET(
  req: NextRequest
) {
  return searchDepartmentsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createDepartmentHandler(
    req
  );
}