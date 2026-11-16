import type { NextRequest } from 'next/server';
import { createInventoryLocationHandler, listInventoryLocationsHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return listInventoryLocationsHandler(req); }
export function POST(req: NextRequest) { return createInventoryLocationHandler(req); }
