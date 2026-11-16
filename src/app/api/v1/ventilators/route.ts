import { NextRequest } from 'next/server';
import { ventilatorsHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest) { return ventilatorsHandler(req); }
export async function POST(req: NextRequest) { return ventilatorsHandler(req); }
