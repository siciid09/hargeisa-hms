import type { NextRequest } from 'next/server';
import { handleProcurementLookups } from '@/modules/procurement/procurement.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handleProcurementLookups(request); }
