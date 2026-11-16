import { NextRequest } from 'next/server';

import {
  createSurgeryProcedureHandler,
  searchSurgeryProceduresHandler,
} from '@/modules/surgery-procedures/surgery-procedure.controller';

export async function POST(
  req: NextRequest
) {
  return createSurgeryProcedureHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchSurgeryProceduresHandler(
    req
  );
}