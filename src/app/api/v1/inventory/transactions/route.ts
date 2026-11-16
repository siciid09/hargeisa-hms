import type { NextRequest } from 'next/server';
import { listStockTransactionsHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return listStockTransactionsHandler(req); }
