import { NextRequest } from 'next/server';
import { dietaryCatalogHandler } from '@/modules/dietary/dietary.controller';
export function POST(req: NextRequest) { return dietaryCatalogHandler(req); }
