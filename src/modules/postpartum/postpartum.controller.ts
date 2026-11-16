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
  createPostpartumService,
  getPostpartumService,
  searchPostpartumService,
  updatePostpartumService,
} from './postpartum.service';

import type {
  CreatePostpartumDto,
  UpdatePostpartumDto,
} from './postpartum.types';

export async function createPostpartumHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTPARTUM.CREATE
      );

    const body =
      (await req.json()) as CreatePostpartumDto;

    const result =
      await createPostpartumService(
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

export async function searchPostpartumHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTPARTUM.READ
      );

    const url =
      new URL(req.url);

    const input = {
      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      antenatalId:
        url.searchParams.get(
          'antenatalId'
        ) ?? undefined,

      laborId:
        url.searchParams.get(
          'laborId'
        ) ?? undefined,

      deliveryId:
        url.searchParams.get(
          'deliveryId'
        ) ?? undefined,

      postpartumNumber:
        url.searchParams.get(
          'postpartumNumber'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      postpartumDay:
        url.searchParams.get(
          'postpartumDay'
        ) ?? undefined,

      assessedByStaffId:
        url.searchParams.get(
          'assessedByStaffId'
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
      await searchPostpartumService(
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

export async function getPostpartumHandler(
  req: NextRequest,
  postpartumId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTPARTUM.READ
      );

    const result =
      await getPostpartumService(
        auth.organizationId,
        postpartumId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updatePostpartumHandler(
  req: NextRequest,
  postpartumId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTPARTUM.UPDATE
      );

    const body =
      (await req.json()) as UpdatePostpartumDto;

    const result =
      await updatePostpartumService(
        auth.organizationId,
        postpartumId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}