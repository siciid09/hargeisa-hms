import type { NextRequest } from 'next/server';
import { createRequisitionHandler, listRequisitionsHandler } from '@/modules/inventory/inventory.controller';

export function GET(req: NextRequest) { return listRequisitionsHandler(req); }
export function POST(req: NextRequest) { return createRequisitionHandler(req); }
