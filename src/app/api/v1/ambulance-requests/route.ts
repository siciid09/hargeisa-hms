import type { NextRequest } from 'next/server';
import { ambulanceRequestsHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulanceRequestsHandler(req); }
export async function POST(req: NextRequest) { return ambulanceRequestsHandler(req); }
