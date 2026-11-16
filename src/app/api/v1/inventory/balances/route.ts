import type { NextRequest } from 'next/server';
import { listStockBalancesHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return listStockBalancesHandler(req); }
