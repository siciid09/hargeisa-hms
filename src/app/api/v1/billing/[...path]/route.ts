import { handleBillingRequest } from '@/modules/billing/billing.controller';
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ path: string[] }> };
export const GET = (request: NextRequest, context: Context) => handleBillingRequest(request, context);
export const POST = (request: NextRequest, context: Context) => handleBillingRequest(request, context);
export const PATCH = (request: NextRequest, context: Context) => handleBillingRequest(request, context);
export const PUT = (request: NextRequest, context: Context) => handleBillingRequest(request, context);
export const DELETE = (request: NextRequest, context: Context) => handleBillingRequest(request, context);
