/**
 * 15B — Imaging Reports
 * Strictly based on hms.imaging_reports.
 */

export interface ImagingReportRow {
  id: string;
  imaging_order_id: string;
  patient_id: string;
  encounter_id: string | null;
  radiologist_staff_id: string | null;
  findings: string | null;
  impression: string | null;
  status: string;
  issued_at: Date | string | null;
  verified_at: Date | string | null;
  metadata: Record<string, unknown>;
}

export interface ImagingReport {
  id: string;
  imagingOrderId: string;
  patientId: string;
  encounterId: string | null;
  radiologistStaffId: string | null;
  findings: string | null;
  impression: string | null;
  status: string;
  issuedAt: string | null;
  verifiedAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateImagingReportDto {
  imagingOrderId: string;
  patientId: string;
  encounterId?: string | null;
  radiologistStaffId?: string | null;
  findings?: string | null;
  impression?: string | null;
  status?: string;
  issuedAt?: string | null;
  verifiedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateImagingReportDto {
  imagingOrderId?: string;
  patientId?: string;
  encounterId?: string | null;
  radiologistStaffId?: string | null;
  findings?: string | null;
  impression?: string | null;
  status?: string;
  issuedAt?: string | null;
  verifiedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchImagingReportsDto {
  imagingOrderId?: string;
  patientId?: string;
  encounterId?: string;
  radiologistStaffId?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface ImagingReportListResult {
  items: ImagingReport[];
  total: number;
  limit: number;
  offset: number;
}