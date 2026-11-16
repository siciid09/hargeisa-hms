import { NextRequest } from 'next/server';

import {
  getOperatingTheatreHandler,
  updateOperatingTheatreHandler,
} from '@/modules/operating-theatres/operating-theatre.controller';

interface RouteContext {
  params: Promise<{
    operatingTheatreId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    operatingTheatreId,
  } = await context.params;

  return getOperatingTheatreHandler(
    req,
    operatingTheatreId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    operatingTheatreId,
  } = await context.params;

  return updateOperatingTheatreHandler(
    req,
    operatingTheatreId
  );
}