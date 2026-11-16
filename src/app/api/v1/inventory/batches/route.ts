import type { NextRequest } from 'next/server';
import { createInventoryBatchHandler, listInventoryBatchesHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return listInventoryBatchesHandler(req); }
export function POST(req: NextRequest) { return createInventoryBatchHandler(req); }
