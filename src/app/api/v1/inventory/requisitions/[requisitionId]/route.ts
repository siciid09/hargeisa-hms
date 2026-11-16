import type { NextRequest } from 'next/server';
import { getRequisitionHandler, updateRequisitionHandler } from '@/modules/inventory/inventory.controller';

type Context = { params: Promise<{ requisitionId: string }> };
export async function GET(req: NextRequest, context: Context) { return getRequisitionHandler(req, (await context.params).requisitionId); }
export function PATCH(req: NextRequest, context: Context) { return context.params.then(({ requisitionId }) => updateRequisitionHandler(req, requisitionId)); }
