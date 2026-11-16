import type { NextRequest } from 'next/server';
import { ambulanceStaffHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest) { return ambulanceStaffHandler(req); }
