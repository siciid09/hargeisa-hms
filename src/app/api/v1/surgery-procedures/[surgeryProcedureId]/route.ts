import { NextRequest } from 'next/server';

import {
  getSurgeryProcedureHandler,
  updateSurgeryProcedureHandler,
} from '@/modules/surgery-procedures/surgery-procedure.controller';

interface RouteContext {
  params: Promise<{
    surgeryProcedureId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    surgeryProcedureId,
  } = await context.params;

  return getSurgeryProcedureHandler(
    req,
    surgeryProcedureId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    surgeryProcedureId,
  } = await context.params;

  return updateSurgeryProcedureHandler(
    req,
    surgeryProcedureId
  );
}