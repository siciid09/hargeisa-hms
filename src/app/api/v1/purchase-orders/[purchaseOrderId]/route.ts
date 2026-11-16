import type { NextRequest } from 'next/server';
import { handlePurchaseOrder } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ purchaseOrderId: string }> };
export function GET(request: NextRequest, context: RouteContext) { return handlePurchaseOrder(request, context); }
export function PATCH(request: NextRequest, context: RouteContext) { return handlePurchaseOrder(request, context); }
