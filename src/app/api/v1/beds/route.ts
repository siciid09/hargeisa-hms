import { NextRequest } from 'next/server';
import { searchBedsHandler } from '@/modules/beds/bed.controller';

export async function GET(req: NextRequest) {
  return searchBedsHandler(req);
}
