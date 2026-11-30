import type { NextRequest } from 'next/server';
import { orderResultsHandler } from '@/modules/laboratory-workflow/order-results';

// POST /api/v1/lab-orders/{id}/results: all results of one order in one step (released as preliminary)
export async function POST(req: NextRequest, ctx: { params: Promise<{ labOrderId: string }> }) {
  return orderResultsHandler(req, (await ctx.params).labOrderId);
}
