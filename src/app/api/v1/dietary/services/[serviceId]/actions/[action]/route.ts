import { NextRequest } from 'next/server';
import { dietaryServiceActionHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ serviceId: string; action: string }> };
export async function POST(req: NextRequest, context: Context) { const params = await context.params; return dietaryServiceActionHandler(req, params.serviceId, params.action); }
