import type { NextRequest } from 'next/server';
import { ambulanceCrewHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest, context: RouteContext<'/api/v1/ambulances/[ambulanceId]/crew'>) { return ambulanceCrewHandler(req, (await context.params).ambulanceId); }
export async function POST(req: NextRequest, context: RouteContext<'/api/v1/ambulances/[ambulanceId]/crew'>) { return ambulanceCrewHandler(req, (await context.params).ambulanceId); }
