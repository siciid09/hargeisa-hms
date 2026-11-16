import { NextRequest } from 'next/server';
import { dietaryAccessScopesHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryAccessScopesHandler(req); }
