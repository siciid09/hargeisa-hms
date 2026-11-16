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
  createDeliveryService,
  getDeliveryService,
  searchDeliveryService,
  updateDeliveryService,
} from './delivery.service';

import type {
  CreateDeliveryDto,
  UpdateDeliveryDto,
} from './delivery.types';

export async function createDeliveryHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.DELIVERIES.CREATE
      );

    const body =
      (await req.json()) as CreateDeliveryDto;

    const result =
      await createDeliveryService(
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

export async function searchDeliveryHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.DELIVERIES.READ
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

      deliveryNumber:
        url.searchParams.get(
          'deliveryNumber'
        ) ?? undefined,

      deliveryMode:
        url.searchParams.get(
          'deliveryMode'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      deliveringStaffId:
        url.searchParams.get(
          'deliveringStaffId'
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
      await searchDeliveryService(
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

export async function getDeliveryHandler(
  req: NextRequest,
  deliveryId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.DELIVERIES.READ
      );

    const result =
      await getDeliveryService(
        auth.organizationId,
        deliveryId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateDeliveryHandler(
  req: NextRequest,
  deliveryId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.DELIVERIES.UPDATE
      );

    const body =
      (await req.json()) as UpdateDeliveryDto;

    const result =
      await updateDeliveryService(
        auth.organizationId,
        deliveryId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}