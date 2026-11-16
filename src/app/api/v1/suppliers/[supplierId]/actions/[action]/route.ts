import type { NextRequest } from 'next/server';
import { handleSupplierAction } from '@/modules/suppliers/supplier.controller';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ supplierId: string; action: string }> };
export function POST(request: NextRequest, context: Context) { return handleSupplierAction(request, context); }
