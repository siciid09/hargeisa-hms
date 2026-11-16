import { NextRequest } from 'next/server';

import {
  createClinicalHandoverHandler,
  searchClinicalHandoversHandler,
} from '@/modules/clinical-handovers/clinical-handover.controller';

export async function POST(req: NextRequest) {
  return createClinicalHandoverHandler(req);
}

export async function GET(req: NextRequest) {
  return searchClinicalHandoversHandler(req);
}