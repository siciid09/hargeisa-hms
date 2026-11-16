import { NextRequest } from 'next/server';

import {
  createSpecimenHandler,
  searchSpecimensHandler,
} from '@/modules/specimens/specimen.controller';

export async function POST(
  req: NextRequest
) {
  return createSpecimenHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchSpecimensHandler(
    req
  );
}