import { NextRequest } from 'next/server';
import { dietaryOptionsHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryOptionsHandler(req); }
