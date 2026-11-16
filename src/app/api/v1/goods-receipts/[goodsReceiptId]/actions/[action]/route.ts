import type { NextRequest } from 'next/server';
import { handleGoodsReceiptAction } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ goodsReceiptId: string; action: string }> };
export function POST(request: NextRequest, context: RouteContext) { return handleGoodsReceiptAction(request, context); }
