import { NextRequest } from 'next/server';

import {
  createWardHandler,
  searchWardsHandler,
} from '@/modules/wards/ward.controller';

export async function GET(
  req: NextRequest
) {
  return searchWardsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createWardHandler(
    req
  );
}