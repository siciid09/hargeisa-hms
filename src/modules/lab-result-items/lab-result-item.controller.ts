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
  createLabResultItemService,
  searchLabResultItemsService,
} from './lab-result-item.service';

import {
  CreateLabResultItemDto,
} from './lab-result-item.types';

export async function createLabResultItemHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_RESULT_ITEMS.CREATE
      );

    const body =
      (await req.json()) as CreateLabResultItemDto;

    const result =
      await createLabResultItemService(
        auth.organizationId,
        auth.userId,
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

export async function searchLabResultItemsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_RESULT_ITEMS.READ
      );

    const url =
      new URL(req.url);

    const limitParam =
      url.searchParams.get('limit');

    const offsetParam =
      url.searchParams.get('offset');

    const input = {
      labResultId:
        url.searchParams.get(
          'labResultId'
        ) ?? undefined,

      analyteCode:
        url.searchParams.get(
          'analyteCode'
        ) ?? undefined,

      analyteName:
        url.searchParams.get(
          'analyteName'
        ) ?? undefined,

      abnormalFlag:
        url.searchParams.get(
          'abnormalFlag'
        ) ?? undefined,

      limit:
        limitParam !== null
          ? Number(limitParam)
          : undefined,

      offset:
        offsetParam !== null
          ? Number(offsetParam)
          : undefined,
    };

    const result =
      await searchLabResultItemsService(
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
