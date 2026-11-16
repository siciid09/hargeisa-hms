import { NextRequest } from 'next/server';

import {
  createOperatingTheatreHandler,
  searchOperatingTheatresHandler,
} from '@/modules/operating-theatres/operating-theatre.controller';

export async function POST(
  req: NextRequest
) {
  return createOperatingTheatreHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchOperatingTheatresHandler(
    req
  );
}