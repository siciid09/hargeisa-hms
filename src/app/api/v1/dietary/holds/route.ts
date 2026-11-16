import { NextRequest } from 'next/server';
import { dietaryHoldsHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryHoldsHandler(req); }
export function POST(req: NextRequest) { return dietaryHoldsHandler(req); }
