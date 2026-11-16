import { NextRequest } from 'next/server';
import { createProviderHandler, searchProvidersHandler } from '@/modules/providers/provider.controller';

export function GET(req: NextRequest) { return searchProvidersHandler(req); }
export function POST(req: NextRequest) { return createProviderHandler(req); }
