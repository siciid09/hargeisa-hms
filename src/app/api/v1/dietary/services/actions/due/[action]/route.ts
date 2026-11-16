import { NextRequest } from 'next/server';
import { dietaryDueOutcomeHandler } from '@/modules/dietary/dietary.controller';
type Context = { params: Promise<{ action: string }> };
export async function POST(req: NextRequest, context: Context) { return dietaryDueOutcomeHandler(req, (await context.params).action); }
