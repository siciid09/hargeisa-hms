import type { NextRequest } from 'next/server';
import { handleSupplierItem } from '@/modules/suppliers/supplier.controller';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ supplierId: string }> };
export function GET(request: NextRequest, context: Context) { return handleSupplierItem(request, context); }
export function PATCH(request: NextRequest, context: Context) { return handleSupplierItem(request, context); }
