import type { NextRequest } from 'next/server';
import { handleSupplierCollection } from '@/modules/suppliers/supplier.controller';

export const dynamic = 'force-dynamic';
export function GET(request: NextRequest) { return handleSupplierCollection(request); }
export function POST(request: NextRequest) { return handleSupplierCollection(request); }
