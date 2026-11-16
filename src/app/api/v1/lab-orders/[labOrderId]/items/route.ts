import { NextRequest } from 'next/server';
import { addLabOrderItemsHandler, getLabOrderItemsHandler } from '@/modules/lab-orders/lab-order-item.controller';

export async function GET(req: NextRequest, ctx: { params: Promise<{ labOrderId: string }> }) {
  const { labOrderId } = await ctx.params;
  return getLabOrderItemsHandler(req, labOrderId);
}
export async function POST(req: NextRequest, ctx: { params: Promise<{ labOrderId: string }> }) {
  const { labOrderId } = await ctx.params;
  return addLabOrderItemsHandler(req, labOrderId);
}
