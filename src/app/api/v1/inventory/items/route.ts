import type { NextRequest } from 'next/server';
import { createInventoryItemHandler, listInventoryItemsHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return listInventoryItemsHandler(req); }
export function POST(req: NextRequest) { return createInventoryItemHandler(req); }
