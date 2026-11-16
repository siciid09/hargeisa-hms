import { NextRequest } from 'next/server';
import { dietaryClarificationsHandler } from '@/modules/dietary/dietary.controller';
export function POST(req: NextRequest) { return dietaryClarificationsHandler(req); }
