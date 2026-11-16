import { handleBillingRequest } from '@/modules/billing/billing.controller';
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => handleBillingRequest(request);
export const POST = (request: NextRequest) => handleBillingRequest(request);
