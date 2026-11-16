import type { NextRequest } from 'next/server';
import { inventoryLookupsHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return inventoryLookupsHandler(req); }
