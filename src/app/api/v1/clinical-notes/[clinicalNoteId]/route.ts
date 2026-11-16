import { NextRequest } from 'next/server';

import {
  getClinicalNoteHandler,
  updateClinicalNoteHandler,
  deleteClinicalNoteHandler,
} from '@/modules/clinical-notes/clinical-note.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      clinicalNoteId: string;
    }>;
  }
) {
  const {
    clinicalNoteId,
  } = await params;

  return getClinicalNoteHandler(
    req,
    {
      clinicalNoteId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      clinicalNoteId: string;
    }>;
  }
) {
  const {
    clinicalNoteId,
  } = await params;

  return updateClinicalNoteHandler(
    req,
    {
      clinicalNoteId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      clinicalNoteId: string;
    }>;
  }
) {
  const {
    clinicalNoteId,
  } = await params;

  return deleteClinicalNoteHandler(
    req,
    {
      clinicalNoteId,
    }
  );
}