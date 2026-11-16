import { NextRequest } from 'next/server';
import { dietaryConfigurationHandler } from '@/modules/dietary/dietary.controller';
export function POST(req: NextRequest) { return dietaryConfigurationHandler(req); }
