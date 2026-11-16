import type { NextRequest } from 'next/server';
import { postNursingNoteFinalize } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, context: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await context.params;
  return postNursingNoteFinalize(request,noteId);
}
