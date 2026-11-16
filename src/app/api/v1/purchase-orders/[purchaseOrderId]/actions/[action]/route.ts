import type { NextRequest } from 'next/server';
import { handlePurchaseOrderAction } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ purchaseOrderId: string; action: string }> };
export function POST(request: NextRequest, context: RouteContext) { return handlePurchaseOrderAction(request, context); }
