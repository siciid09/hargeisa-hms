import { NextRequest } from 'next/server';

import {
  getAdmissionHandler,
  updateAdmissionHandler,
  deleteAdmissionHandler,
} from '@/modules/admissions/admission.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      admissionId: string;
    }>;
  }
) {
  const {
    admissionId,
  } = await params;

  return getAdmissionHandler(
    req,
    {
      admissionId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      admissionId: string;
    }>;
  }
) {
  const {
    admissionId,
  } = await params;

  return updateAdmissionHandler(
    req,
    {
      admissionId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      admissionId: string;
    }>;
  }
) {
  const {
    admissionId,
  } = await params;

  return deleteAdmissionHandler(
    req,
    {
      admissionId,
    }
  );
}