import { NextRequest } from 'next/server';

import {
  createPostpartumHandler,
  searchPostpartumHandler,
} from '@/modules/postpartum/postpartum.controller';

export async function POST(
  req: NextRequest
) {
  return createPostpartumHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchPostpartumHandler(
    req
  );
}
