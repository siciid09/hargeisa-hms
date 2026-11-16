import type { NextRequest } from 'next/server';
import { transferStockHandler } from '@/modules/inventory/inventory.controller';

export function POST(req: NextRequest) { return transferStockHandler(req); }
