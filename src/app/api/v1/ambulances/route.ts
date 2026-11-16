import type { NextRequest } from 'next/server';
import { ambulancesHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulancesHandler(req); }
export async function POST(req: NextRequest) { return ambulancesHandler(req); }
