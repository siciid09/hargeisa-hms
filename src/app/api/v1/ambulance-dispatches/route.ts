import type { NextRequest } from 'next/server';
import { ambulanceDispatchesHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulanceDispatchesHandler(req); }
