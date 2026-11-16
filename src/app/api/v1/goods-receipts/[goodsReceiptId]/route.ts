import type { NextRequest } from 'next/server';
import { handleGoodsReceipt } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ goodsReceiptId: string }> };
export function GET(request: NextRequest, context: RouteContext) { return handleGoodsReceipt(request, context); }
export function PATCH(request: NextRequest, context: RouteContext) { return handleGoodsReceipt(request, context); }
