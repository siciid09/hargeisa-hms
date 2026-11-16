import type { NextRequest } from 'next/server';
import { ambulanceFacilitiesHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulanceFacilitiesHandler(req); }
