import type { NextRequest } from 'next/server';
import { ambulanceHandoversHandler } from '@/modules/ambulance/ambulance.controller';

type RouteParams = { params: Promise<{ tripId: string }> };

export async function GET(req: NextRequest, context: RouteParams) {
  return ambulanceHandoversHandler(req, (await context.params).tripId);
}

export async function POST(req: NextRequest, context: RouteParams) {
  return ambulanceHandoversHandler(req, (await context.params).tripId);
}
