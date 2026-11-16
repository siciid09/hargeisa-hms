import { NextRequest } from 'next/server';
import { dietaryOrderHistoryHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ orderId: string }> };
export async function GET(req: NextRequest, context: Context) { return dietaryOrderHistoryHandler(req, (await context.params).orderId); }
