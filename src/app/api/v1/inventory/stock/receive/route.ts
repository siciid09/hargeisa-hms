import type { NextRequest } from 'next/server';
import { receiveStockHandler } from '@/modules/inventory/inventory.controller';

export function POST(req: NextRequest) { return receiveStockHandler(req); }
