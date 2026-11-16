import { NextRequest } from 'next/server';
import { getProviderHandler, updateProviderHandler } from '@/modules/providers/provider.controller';

type RouteContext = { params: Promise<{ providerId: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { providerId } = await context.params;
  return getProviderHandler(req, providerId);
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const { providerId } = await context.params;
  return updateProviderHandler(req, providerId);
}
