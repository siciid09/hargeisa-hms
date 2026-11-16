import { NextRequest } from 'next/server';
import { getProviderFiltersHandler } from '@/modules/providers/provider.controller';

export function GET(req: NextRequest) { return getProviderFiltersHandler(req); }
