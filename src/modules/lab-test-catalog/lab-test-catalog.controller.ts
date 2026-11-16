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
  createLabTestCatalogService,
  deleteLabTestCatalogService,
  getLabTestCatalogService,
  searchLabTestCatalogService,
  updateLabTestCatalogService,
} from './lab-test-catalog.service';

import {
  CreateLabTestCatalogDto,
  UpdateLabTestCatalogDto,
} from './lab-test-catalog.types';

export async function createLabTestCatalogHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_TEST_CATALOG.CREATE
      );

    const body =
      (await req.json()) as CreateLabTestCatalogDto;

    const result =
      await createLabTestCatalogService(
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

export async function searchLabTestCatalogHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_TEST_CATALOG.READ
      );

    const url =
      new URL(req.url);

    const limitParam =
      url.searchParams.get('limit');

    const offsetParam =
      url.searchParams.get('offset');

    const activeParam =
      url.searchParams.get('active');

    const input = {
      code:
        url.searchParams.get('code') ??
        undefined,

      name:
        url.searchParams.get('name') ??
        undefined,

      category:
        url.searchParams.get('category') ??
        undefined,

      specimenType:
        url.searchParams.get(
          'specimenType'
        ) ?? undefined,

      active:
        activeParam === 'true'
          ? true
          : activeParam === 'false'
            ? false
            : undefined,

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
      await searchLabTestCatalogService(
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

export async function getLabTestCatalogHandler(
  req: NextRequest,
  labTestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_TEST_CATALOG.READ
      );

    const result =
      await getLabTestCatalogService(
        auth.organizationId,
        labTestId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateLabTestCatalogHandler(
  req: NextRequest,
  labTestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_TEST_CATALOG.UPDATE
      );

    const body =
      (await req.json()) as UpdateLabTestCatalogDto;

    const result =
      await updateLabTestCatalogService(
        auth.organizationId,
        auth.userId,
        labTestId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteLabTestCatalogHandler(
  req: NextRequest,
  labTestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_TEST_CATALOG.DELETE
      );

    const result =
      await deleteLabTestCatalogService(
        auth.organizationId,
        auth.userId,
        labTestId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}
