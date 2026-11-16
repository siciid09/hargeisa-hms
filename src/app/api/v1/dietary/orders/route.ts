import { NextRequest } from 'next/server';
import { dietaryOrdersHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryOrdersHandler(req); }
export function POST(req: NextRequest) { return dietaryOrdersHandler(req); }
