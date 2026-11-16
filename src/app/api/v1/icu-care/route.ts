import { NextRequest } from 'next/server';

import {
  createIcuCareHandler,
  searchIcuCareHandler,
} from '@/modules/icu-care/icu-care.controller';

export async function POST(
  req: NextRequest
) {
  return createIcuCareHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchIcuCareHandler(
    req
  );
}