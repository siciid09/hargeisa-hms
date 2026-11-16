import type { NextRequest } from 'next/server';
import { ambulancePatientsHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulancePatientsHandler(req); }
