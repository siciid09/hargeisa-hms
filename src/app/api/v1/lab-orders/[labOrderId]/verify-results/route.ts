import type { NextRequest } from 'next/server';
import { verifyOrderResultsHandler } from '@/modules/laboratory-workflow/order-results';

// POST /api/v1/lab-orders/{id}/verify-results: verify every released result of the order
export async function POST(req: NextRequest, ctx: { params: Promise<{ labOrderId: string }> }) {
  return verifyOrderResultsHandler(req, (await ctx.params).labOrderId);
}
