import { NextRequest } from 'next/server';
import { dietaryMealWindowHandler } from '@/modules/dietary/dietary.controller';
export function POST(req: NextRequest) { return dietaryMealWindowHandler(req); }
