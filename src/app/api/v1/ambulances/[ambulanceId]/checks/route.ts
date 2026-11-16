import type { NextRequest } from 'next/server';
import { ambulanceChecksHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest, context: RouteContext<'/api/v1/ambulances/[ambulanceId]/checks'>) { return ambulanceChecksHandler(req, (await context.params).ambulanceId); }
export async function POST(req: NextRequest, context: RouteContext<'/api/v1/ambulances/[ambulanceId]/checks'>) { return ambulanceChecksHandler(req, (await context.params).ambulanceId); }
