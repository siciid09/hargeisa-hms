export interface TransferHandover {
  id: string;
  transferId: string;
  handedOverByStaffId: string | null;
  receivedByStaffId: string | null;
  handoverAt: string | null;
  situation: string | null;
  background: string | null;
  assessment: string | null;
  recommendation: string | null;
  pendingTasks: string | null;
  medicationsSummary: string | null;
  equipmentSummary: string | null;
  note: string | null;
  createdAt: string;
}

export interface CreateTransferHandoverDTO {
  transferId: string;
  handedOverByStaffId?: string | null;
  receivedByStaffId?: string | null;
  handoverAt?: string | null;
  situation?: string | null;
  background?: string | null;
  assessment?: string | null;
  recommendation?: string | null;
  pendingTasks?: string | null;
  medicationsSummary?: string | null;
  equipmentSummary?: string | null;
  note?: string | null;
}

export interface UpdateTransferHandoverDTO {
  transferId?: string;
  handedOverByStaffId?: string | null;
  receivedByStaffId?: string | null;
  handoverAt?: string | null;
  situation?: string | null;
  background?: string | null;
  assessment?: string | null;
  recommendation?: string | null;
  pendingTasks?: string | null;
  medicationsSummary?: string | null;
  equipmentSummary?: string | null;
  note?: string | null;
}

export interface TransferHandoverSearchDTO {
  transferId?: string;
  handedOverByStaffId?: string;
  receivedByStaffId?: string;
  handoverFrom?: string;
  handoverTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface TransferHandoverListResult {
  data: TransferHandover[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}