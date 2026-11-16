import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './clinical-note.service';

export async function createClinicalNoteHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CLINICAL_NOTES.CREATE
      );

    const body =
      await req.json();

    const note =
      await service.createClinicalNoteService(
        auth.organizationId,
        body,
        auth.userId
      );

    return successResponse(
      note,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchClinicalNotesHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CLINICAL_NOTES.READ
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchClinicalNotesService(
        auth.organizationId,
        searchParams,
        routePatientId
      );

    return successResponse(
      result.data,
      200,
      result.meta
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getClinicalNoteHandler(
  req: NextRequest,
  {
    clinicalNoteId,
  }: {
    clinicalNoteId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CLINICAL_NOTES.READ
      );

    const note =
      await service.getClinicalNoteService(
        auth.organizationId,
        clinicalNoteId
      );

    return successResponse(
      note
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateClinicalNoteHandler(
  req: NextRequest,
  {
    clinicalNoteId,
  }: {
    clinicalNoteId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CLINICAL_NOTES.UPDATE
      );

    const body =
      await req.json();

    const note =
      await service.updateClinicalNoteService(
        auth.organizationId,
        clinicalNoteId,
        body,
        auth.userId
      );

    return successResponse(
      note
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteClinicalNoteHandler(
  req: NextRequest,
  {
    clinicalNoteId,
  }: {
    clinicalNoteId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.CLINICAL_NOTES.DELETE
      );

    const note =
      await service.deleteClinicalNoteService(
        auth.organizationId,
        clinicalNoteId,
        auth.userId
      );

    return successResponse(
      note
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
