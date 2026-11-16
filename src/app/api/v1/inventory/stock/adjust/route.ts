import type { NextRequest } from 'next/server';
import { adjustStockHandler } from '@/modules/inventory/inventory.controller';

export function POST(req: NextRequest) { return adjustStockHandler(req); }
