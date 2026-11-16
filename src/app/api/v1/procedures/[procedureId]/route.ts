import { NextRequest } from 'next/server';

import {
  getProcedureHandler,
  updateProcedureHandler,
  deleteProcedureHandler,
} from '@/modules/procedures/procedure.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      procedureId: string;
    }>;
  }
) {
  const {
    procedureId,
  } = await params;

  return getProcedureHandler(
    req,
    {
      procedureId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      procedureId: string;
    }>;
  }
) {
  const {
    procedureId,
  } = await params;

  return updateProcedureHandler(
    req,
    {
      procedureId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      procedureId: string;
    }>;
  }
) {
  const {
    procedureId,
  } = await params;

  return deleteProcedureHandler(
    req,
    {
      procedureId,
    }
  );
}