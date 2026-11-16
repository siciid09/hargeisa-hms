import { NextRequest } from 'next/server';

import {
  createClinicalNoteHandler,
  searchClinicalNotesHandler,
} from '@/modules/clinical-notes/clinical-note.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      patientId: string;
    }>;
  }
) {
  const {
    patientId,
  } = await params;

  return searchClinicalNotesHandler(
    req,
    patientId
  );
}

export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      patientId: string;
    }>;
  }
) {
  const {
    patientId,
  } = await params;

  const body =
    await req.json();

  const request =
    new Request(
      req.url,
      {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify({
          ...body,
          patientId,
        }),
      }
    );

  return createClinicalNoteHandler(
    request as NextRequest
  );
}