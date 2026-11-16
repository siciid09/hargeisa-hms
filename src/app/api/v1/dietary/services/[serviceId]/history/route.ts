import { NextRequest } from 'next/server';
import { dietaryServiceHistoryHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ serviceId: string }> };
export async function GET(req: NextRequest, context: Context) { return dietaryServiceHistoryHandler(req, (await context.params).serviceId); }
