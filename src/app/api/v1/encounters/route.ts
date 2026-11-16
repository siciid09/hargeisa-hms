import { NextRequest } from 'next/server';

import {
  createEncounterHandler,
  searchEncountersHandler,
} from '@/modules/encounters/encounter.controller';

export async function GET(
  req: NextRequest
) {
  return searchEncountersHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createEncounterHandler(
    req
  );
}