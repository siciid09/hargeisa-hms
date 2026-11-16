import { NextRequest } from 'next/server';

import {
  createIcuBedHandler,
  searchIcuBedsHandler,
} from '@/modules/icu-beds/icu-bed.controller';

export async function POST(
  req: NextRequest
) {
  return createIcuBedHandler(req);
}

export async function GET(
  req: NextRequest
) {
  return searchIcuBedsHandler(req);
}