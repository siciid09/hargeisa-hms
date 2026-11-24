import type { NextRequest } from 'next/server';
import { getPublicSignupHandler, setPublicSignupHandler } from '@/modules/system-settings/public-signup';

// Admin switch for public sign-up (organizations.read / organizations.update: an organization-level choice).
export async function GET(req: NextRequest) { return getPublicSignupHandler(req); }
export async function PUT(req: NextRequest) { return setPublicSignupHandler(req); }
