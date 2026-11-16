import { NextRequest } from 'next/server';
import { icuUnitsHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest) { return icuUnitsHandler(req); }
export async function POST(req: NextRequest) { return icuUnitsHandler(req); }
