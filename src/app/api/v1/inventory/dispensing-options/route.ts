import type { NextRequest } from 'next/server';
import { dispensingInventoryOptionsHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return dispensingInventoryOptionsHandler(req); }
