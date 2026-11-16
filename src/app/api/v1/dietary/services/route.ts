import { NextRequest } from 'next/server';
import { dietaryServiceListHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryServiceListHandler(req); }
