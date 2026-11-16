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
  createLabOrderService,
  getLabOrderService,
  searchLabOrdersService,
  updateLabOrderService,
} from './lab-order.service';

import {
  CreateLabOrderDto,
  UpdateLabOrderDto,
} from './lab-order.types';
import { transitionOrder } from '@/modules/laboratory-workflow/workflow.service';

export async function createLabOrderHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_ORDERS.CREATE
      );

    const body =
      (await req.json()) as CreateLabOrderDto;

    const result =
      await createLabOrderService(
        auth.organizationId,
        body,
        auth.userId
      );

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchLabOrdersHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_ORDERS.READ
      );

    const url =
      new URL(req.url);

    const limitParam =
      url.searchParams.get('limit');

    const offsetParam =
      url.searchParams.get('offset');

    const specimenRequiredParam =
      url.searchParams.get(
        'specimenRequired'
      );

    const input = {
      serviceRequestId:
        url.searchParams.get(
          'serviceRequestId'
        ) ?? undefined,

      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      testId:
        url.searchParams.get(
          'testId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      specimenRequired:
        specimenRequiredParam === 'true'
          ? true
          : specimenRequiredParam === 'false'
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
      await searchLabOrdersService(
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

export async function getLabOrderHandler(
  req: NextRequest,
  labOrderId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_ORDERS.READ
      );

    const result =
      await getLabOrderService(
        auth.organizationId,
        labOrderId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateLabOrderHandler(
  req: NextRequest,
  labOrderId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_ORDERS.UPDATE
      );

    const body =
      (await req.json()) as UpdateLabOrderDto;

    const result =
      await updateLabOrderService(
        auth.organizationId,
        labOrderId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function cancelLabOrderHandler(
  req: NextRequest,
  labOrderId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_ORDERS.CANCEL
      );

    const body = await req.json().catch(() => ({}));
    const reason = body && typeof body.reason === 'string' ? body.reason : undefined;
    const result = await transitionOrder({ organizationId: auth.organizationId, authUserId: auth.userId, id: labOrderId }, 'cancelled', reason);

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}
