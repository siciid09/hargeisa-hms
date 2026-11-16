import { NextRequest } from 'next/server';
import { dietaryAdmissionCandidatesHandler } from '@/modules/dietary/dietary.controller';
export function GET(req: NextRequest) { return dietaryAdmissionCandidatesHandler(req); }
