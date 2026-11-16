import { NextRequest } from 'next/server';

import {
  createSurgeryCaseHandler,
  searchSurgeryCasesHandler,
} from '@/modules/surgery-cases/surgery-case.controller';

export async function POST(
  req: NextRequest
) {
  return createSurgeryCaseHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchSurgeryCasesHandler(
    req
  );
}