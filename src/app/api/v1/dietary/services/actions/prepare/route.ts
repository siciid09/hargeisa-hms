import { NextRequest } from 'next/server';
import { dietaryServicePrepareHandler } from '@/modules/dietary/dietary.controller';
export function POST(req: NextRequest) { return dietaryServicePrepareHandler(req); }
