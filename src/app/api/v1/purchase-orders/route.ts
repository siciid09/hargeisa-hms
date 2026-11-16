import type { NextRequest } from 'next/server';
import { handlePurchaseOrders } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handlePurchaseOrders(request); }
export function POST(request: NextRequest) { return handlePurchaseOrders(request); }
