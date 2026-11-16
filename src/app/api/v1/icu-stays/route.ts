import { NextRequest } from 'next/server';
import { icuStaysHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest) { return icuStaysHandler(req); }
export async function POST(req: NextRequest) { return icuStaysHandler(req); }
