import { NextRequest } from 'next/server';
import { dietaryQueueHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryQueueHandler(req); }
