import { NextRequest } from 'next/server';
import { dietaryEligibleWardHandler } from '@/modules/dietary/dietary.controller';
export function POST(req: NextRequest) { return dietaryEligibleWardHandler(req); }
