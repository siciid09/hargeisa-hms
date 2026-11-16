import { NextRequest } from 'next/server';

import {
  createLabResultItemHandler,
  searchLabResultItemsHandler,
} from '@/modules/lab-result-items/lab-result-item.controller';

export async function POST(
  req: NextRequest
) {
  return createLabResultItemHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchLabResultItemsHandler(
    req
  );
}