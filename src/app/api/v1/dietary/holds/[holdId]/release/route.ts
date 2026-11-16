import { NextRequest } from 'next/server';
import { dietaryHoldReleaseHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ holdId: string }> };
export async function POST(req: NextRequest, context: Context) { return dietaryHoldReleaseHandler(req, (await context.params).holdId); }
