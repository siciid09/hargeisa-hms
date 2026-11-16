import type { NextRequest } from 'next/server';
import { handleGoodsReceipts } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handleGoodsReceipts(request); }
export function POST(request: NextRequest) { return handleGoodsReceipts(request); }
