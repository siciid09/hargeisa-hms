import { NextRequest } from 'next/server';
import { assetMaintenanceActionHandler } from '@/modules/asset-maintenance/asset-maintenance.controller';

interface RouteContext { params: Promise<{ assetMaintenanceId: string; action: string }>; }

export async function POST(req: NextRequest, context: RouteContext) {
  const { assetMaintenanceId, action } = await context.params;
  return assetMaintenanceActionHandler(req, assetMaintenanceId, action);
}
