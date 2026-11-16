import type { NextRequest } from 'next/server';
import { handleSupplierSummary } from '@/modules/suppliers/supplier.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handleSupplierSummary(request); }
