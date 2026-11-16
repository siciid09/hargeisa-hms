import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  errorResponse,
  successResponse,
} from '@/lib/response';

import {
  createNewbornService,
  getNewbornService,
  searchNewbornService,
  updateNewbornService,
} from './newborn.service';

import type {
  CreateNewbornDto,
  UpdateNewbornDto,
} from './newborn.types';

export async function createNewbornHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.NEWBORNS.CREATE
      );

    const body =
      (await req.json()) as CreateNewbornDto;

    const result =
      await createNewbornService(
        auth.organizationId,
        body
      );

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchNewbornHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.NEWBORNS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      motherPatientId:
        url.searchParams.get(
          'motherPatientId'
        ) ?? undefined,

      newbornPatientId:
        url.searchParams.get(
          'newbornPatientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      deliveryId:
        url.searchParams.get(
          'deliveryId'
        ) ?? undefined,

      laborId:
        url.searchParams.get(
          'laborId'
        ) ?? undefined,

      newbornNumber:
        url.searchParams.get(
          'newbornNumber'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      sexAtBirth:
        url.searchParams.get(
          'sexAtBirth'
        ) ?? undefined,

      nicuRequired:
        url.searchParams.get(
          'nicuRequired'
        ) ?? undefined,

      attendingStaffId:
        url.searchParams.get(
          'attendingStaffId'
        ) ?? undefined,

      pediatricStaffId:
        url.searchParams.get(
          'pediatricStaffId'
        ) ?? undefined,

      limit:
        url.searchParams.get(
          'limit'
        ) ?? undefined,

      offset:
        url.searchParams.get(
          'offset'
        ) ?? undefined,
    };

    const result =
      await searchNewbornService(
        auth.organizationId,
        input
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getNewbornHandler(
  req: NextRequest,
  newbornId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.NEWBORNS.READ
      );

    const result =
      await getNewbornService(
        auth.organizationId,
        newbornId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateNewbornHandler(
  req: NextRequest,
  newbornId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.NEWBORNS.UPDATE
      );

    const body =
      (await req.json()) as UpdateNewbornDto;

    const result =
      await updateNewbornService(
        auth.organizationId,
        newbornId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}