import type { NextRequest } from 'next/server';
import { bedBoardHandler } from '@/modules/beds/bed-board';

export const dynamic = 'force-dynamic';
export const GET = (request: NextRequest) => bedBoardHandler(request);
