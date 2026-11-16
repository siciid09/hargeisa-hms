import { NextRequest } from 'next/server';
import { equipmentActionHandler } from '@/modules/assets/asset.controller';

interface RouteContext { params: Promise<{ assetId: string; action: string }>; }

export async function POST(req: NextRequest, context: RouteContext) {
  const { assetId, action } = await context.params;
  return equipmentActionHandler(req, assetId, action);
}
