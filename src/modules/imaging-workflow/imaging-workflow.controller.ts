import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import type { PermissionCode } from '@/lib/authorization.types';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import {
  cancelImagingOrder,
  correctImagingReport,
  createImagingOrder,
  createImagingReport,
  createImagingStudy,
  documentCriticalNotification,
  assignCriticalFollowUpToSelf,
  completeCriticalFollowUp,
  documentCriticalFindingResolution,
  getImagingOrder,
  getImagingOverview,
  getImagingReport,
  getImagingReportHistory,
  getImagingStudy,
  markImagingReportCritical,
  markReportPreliminary,
  performImagingOrder,
  recordCriticalAcknowledgement,
  scheduleImagingOrder,
  searchImagingOrders,
  searchImagingReports,
  searchImagingStudies,
  startImagingOrder,
  updateImagingOrder,
  updateImagingReport,
  updateImagingStudy,
  verifyImagingReport,
} from './imaging-workflow.service';
import { emptyActionSchema } from './imaging-workflow.validation';

type Scope = { organizationId: string; userId: string };
type Work = (scope: Scope) => Promise<unknown>;

async function run(req: NextRequest, permission: PermissionCode, work: Work, status = 200) {
  try {
    const auth = await requirePermission(req, permission);
    return successResponse(await work({ organizationId: auth.organizationId, userId: auth.userId }), status);
  } catch (error) {
    return errorResponse(error);
  }
}

async function body(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ValidationError('Request body must be valid JSON.');
  }
}

async function requireEmptyBody(req: NextRequest) {
  const text = await req.text();
  if (!text.trim()) return;
  let value: unknown;
  try { value = JSON.parse(text) as unknown; }
  catch { throw new ValidationError('Action request body must be empty or a valid empty JSON object.'); }
  const result = emptyActionSchema.safeParse(value);
  if (!result.success) throw new ValidationError('This workflow action does not accept client-supplied fields.', result.error.flatten());
}

function queryInput(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  return {
    q: params.get('q') ?? undefined,
    status: params.get('status') ?? undefined,
    patientId: params.get('patientId') ?? undefined,
    imagingOrderId: params.get('imagingOrderId') ?? undefined,
    imagingStudyId: params.get('imagingStudyId') ?? undefined,
    limit: params.get('limit') ?? undefined,
    offset: params.get('offset') ?? undefined,
  };
}

export const imagingOverviewHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_ORDERS.READ, ({ organizationId }) => getImagingOverview(organizationId));

export const searchImagingOrdersHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_ORDERS.READ, ({ organizationId }) => searchImagingOrders(organizationId, queryInput(req)));
export const createImagingOrderHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_ORDERS.CREATE, async ({ organizationId, userId }) => createImagingOrder(organizationId, userId, await body(req)), 201);
export const getImagingOrderHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_ORDERS.READ, ({ organizationId }) => getImagingOrder(organizationId, id));
export const updateImagingOrderHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_ORDERS.UPDATE, async ({ organizationId, userId }) => updateImagingOrder(organizationId, userId, id, await body(req)));
export const scheduleImagingOrderHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_ORDERS.SCHEDULE, async ({ organizationId, userId }) => scheduleImagingOrder(organizationId, userId, id, await body(req)));
export const startImagingOrderHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_ORDERS.PERFORM, async ({ organizationId, userId }) => { await requireEmptyBody(req); return startImagingOrder(organizationId, userId, id); });
export const performImagingOrderHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_ORDERS.PERFORM, async ({ organizationId, userId }) => { await requireEmptyBody(req); return performImagingOrder(organizationId, userId, id); });
export const cancelImagingOrderHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_ORDERS.CANCEL, async ({ organizationId, userId }) => cancelImagingOrder(organizationId, userId, id, await body(req)));

export const searchImagingStudiesHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_STUDIES.READ, ({ organizationId }) => searchImagingStudies(organizationId, queryInput(req)));
export const createImagingStudyHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_STUDIES.CREATE, async ({ organizationId, userId }) => createImagingStudy(organizationId, userId, await body(req)), 201);
export const getImagingStudyHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_STUDIES.READ, ({ organizationId }) => getImagingStudy(organizationId, id));
export const updateImagingStudyHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_STUDIES.UPDATE, async ({ organizationId, userId }) => updateImagingStudy(organizationId, userId, id, await body(req)));

export const searchImagingReportsHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_REPORTS.READ, ({ organizationId }) => searchImagingReports(organizationId, queryInput(req)));
export const createImagingReportHandler = (req: NextRequest) => run(req, PERMISSIONS.IMAGING_REPORTS.CREATE, async ({ organizationId, userId }) => createImagingReport(organizationId, userId, await body(req)), 201);
export const getImagingReportHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.READ, ({ organizationId }) => getImagingReport(organizationId, id));
export const updateImagingReportHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.UPDATE, async ({ organizationId, userId }) => updateImagingReport(organizationId, userId, id, await body(req)));
export const markReportPreliminaryHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.UPDATE, async ({ organizationId, userId }) => { await requireEmptyBody(req); return markReportPreliminary(organizationId, userId, id); });
export const verifyImagingReportHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.VERIFY, async ({ organizationId, userId }) => { await requireEmptyBody(req); return verifyImagingReport(organizationId, userId, id); });
export const correctImagingReportHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.CORRECT, async ({ organizationId, userId }) => correctImagingReport(organizationId, userId, id, await body(req)));
export const markCriticalReportHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.UPDATE, async ({ organizationId, userId }) => { await requireEmptyBody(req); return markImagingReportCritical(organizationId, userId, id); });
export const documentCriticalNotificationHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.CRITICAL_NOTIFY, async ({ organizationId, userId }) => documentCriticalNotification(organizationId, userId, id, await body(req)));
export const acknowledgeCriticalFindingHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.CRITICAL_NOTIFY, async ({ organizationId, userId }) => recordCriticalAcknowledgement(organizationId, userId, id, await body(req)));
export const assignCriticalFollowUpHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.FOLLOW_UP, async ({ organizationId, userId }) => assignCriticalFollowUpToSelf(organizationId, userId, id, await body(req)));
export const completeCriticalFollowUpHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.FOLLOW_UP, async ({ organizationId, userId }) => completeCriticalFollowUp(organizationId, userId, id, await body(req)));
export const resolveCriticalFindingHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.FOLLOW_UP, async ({ organizationId, userId }) => documentCriticalFindingResolution(organizationId, userId, id, await body(req)));
export const imagingReportHistoryHandler = (req: NextRequest, id: string) => run(req, PERMISSIONS.IMAGING_REPORTS.READ, ({ organizationId }) => getImagingReportHistory(organizationId, id));
