export const ORDER_STATUSES = ['ordered', 'scheduled', 'in_progress', 'performed', 'completed', 'cancelled'] as const;
export const STUDY_STATUSES = ['legacy_unclassified', 'received', 'in_reporting', 'reported', 'cancelled'] as const;
export const REPORT_STATUSES = ['draft', 'preliminary', 'verified', 'amended', 'cancelled'] as const;

export type OrderStatus = typeof ORDER_STATUSES[number];
export type StudyStatus = typeof STUDY_STATUSES[number];
export type ReportStatus = typeof REPORT_STATUSES[number];

export type ImagingServiceRequestOption = { id: string; status: string };

export function eligibleImagingServiceRequests<T extends ImagingServiceRequestOption>(
  requests: readonly T[],
  orderedServiceRequestIds: ReadonlySet<string>,
): T[] {
  return requests.filter((request) =>
    !orderedServiceRequestIds.has(request.id) &&
    request.status !== 'cancelled' &&
    request.status !== 'completed'
  );
}

const orderTransitions: Record<OrderStatus, readonly OrderStatus[]> = {
  ordered: ['scheduled', 'cancelled'],
  scheduled: ['scheduled', 'in_progress', 'cancelled'],
  in_progress: ['performed'],
  performed: ['completed'],
  completed: [],
  cancelled: [],
};

const studyTransitions: Record<StudyStatus, readonly StudyStatus[]> = {
  legacy_unclassified: ['received', 'in_reporting', 'cancelled'],
  received: ['in_reporting', 'cancelled'],
  in_reporting: ['reported', 'cancelled'],
  reported: ['in_reporting'],
  cancelled: [],
};

const reportTransitions: Record<ReportStatus, readonly ReportStatus[]> = {
  draft: ['preliminary', 'cancelled'],
  preliminary: ['verified', 'cancelled'],
  verified: ['amended'],
  amended: ['verified', 'amended'],
  cancelled: [],
};

export function canTransitionOrder(from: string, to: string): to is OrderStatus {
  return ORDER_STATUSES.includes(from as OrderStatus) && orderTransitions[from as OrderStatus].includes(to as OrderStatus);
}

export function canTransitionStudy(from: string, to: string): to is StudyStatus {
  return STUDY_STATUSES.includes(from as StudyStatus) && studyTransitions[from as StudyStatus].includes(to as StudyStatus);
}

export function canTransitionReport(from: string, to: string): to is ReportStatus {
  return REPORT_STATUSES.includes(from as ReportStatus) && reportTransitions[from as ReportStatus].includes(to as ReportStatus);
}

export function canVerifyReport(input: {
  status: string;
  orderStatus: string;
  findings: string | null;
  impression: string | null;
  isCritical: boolean;
  notificationDocumented: boolean;
}): boolean {
  return (input.status === 'preliminary' || input.status === 'amended') &&
    (input.orderStatus === 'performed' || input.orderStatus === 'completed') &&
    Boolean(input.findings?.trim()) && Boolean(input.impression?.trim()) &&
    (!input.isCritical || input.notificationDocumented);
}

export function canAmendReport(status: string): boolean {
  return status === 'verified' || status === 'amended';
}

export function canCancelOrder(status: string, hasStudy: boolean): boolean {
  return (status === 'ordered' || status === 'scheduled') && !hasStudy;
}
