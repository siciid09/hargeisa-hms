import type { NextRequest } from 'next/server';
import { patchNursingDraftNote } from '@/modules/nursing/nursing.controller';

export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest, context: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await context.params;
  return patchNursingDraftNote(request,noteId);
}
