import type { NextRequest } from 'next/server';
import { actOnRequisitionHandler } from '@/modules/inventory/inventory.controller';

type Context = { params: Promise<{ requisitionId: string }> };
export function POST(req: NextRequest, context: Context) { return context.params.then(({ requisitionId }) => actOnRequisitionHandler(req, requisitionId)); }
