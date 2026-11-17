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
  createGasTypeService,
  getGasTypeService,
  searchGasTypesService,
  updateGasTypeService,
} from './gas-type.service';

import type {
  CreateGasTypeDto,
  UpdateGasTypeDto,
} from './gas-type.types';
import { recordAuditEvent } from '@/modules/audit/audit.writer';

/**
 * CREATE
 */

export async function createGasTypeHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_TYPES.CREATE
      );

    const body =
      (await req.json()) as CreateGasTypeDto;

    const result =
      await createGasTypeService(
        auth.organizationId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'GAS_TYPE_CREATED', entityType: 'gas_types', entityId: result.id, newValues: result });

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * LIST / SEARCH
 */

export async function searchGasTypesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_TYPES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      code:
        url.searchParams.get(
          'code'
        ) ?? undefined,

      name:
        url.searchParams.get(
          'name'
        ) ?? undefined,

      unit:
        url.searchParams.get(
          'unit'
        ) ?? undefined,

      active:
        url.searchParams.get(
          'active'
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
      await searchGasTypesService(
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

/**
 * GET ONE
 */

export async function getGasTypeHandler(
  req: NextRequest,
  gasTypeId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_TYPES.READ
      );

    const result =
      await getGasTypeService(
        auth.organizationId,
        gasTypeId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * UPDATE
 */

export async function updateGasTypeHandler(
  req: NextRequest,
  gasTypeId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.GAS_TYPES.UPDATE
      );

    const body =
      (await req.json()) as UpdateGasTypeDto;

    const result =
      await updateGasTypeService(
        auth.organizationId,
        gasTypeId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'GAS_TYPE_UPDATED', entityType: 'gas_types', entityId: result.id, newValues: { ...result, changedFields: Object.keys(body ?? {}) } });

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}