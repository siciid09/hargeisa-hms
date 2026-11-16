import { NextRequest } from 'next/server';

import {
  createNewbornHandler,
  searchNewbornHandler,
} from '@/modules/newborns/newborn.controller';

export async function POST(
  req: NextRequest
) {
  return createNewbornHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchNewbornHandler(
    req
  );
}
