import type { NextRequest } from 'next/server';
import { ambulanceTripsHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulanceTripsHandler(req); }
