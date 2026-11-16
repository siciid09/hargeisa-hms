import { NextRequest } from 'next/server';
import { dietaryOrderActionHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ orderId: string; action: string }> };
export async function POST(req: NextRequest, context: Context) { const params = await context.params; return dietaryOrderActionHandler(req, params.orderId, params.action); }
