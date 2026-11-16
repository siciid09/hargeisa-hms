import { NextRequest } from 'next/server';
import { dietaryCatalogUpdateHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ catalogId: string }> };
export async function PATCH(req: NextRequest, context: Context) { return dietaryCatalogUpdateHandler(req, (await context.params).catalogId); }
