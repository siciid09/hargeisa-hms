/**
 * 15A — Imaging Orders
 * Types strictly based on hms.imaging_orders.
 */

export interface ImagingOrderRow {
  id: string;
  service_request_id: string;
  patient_id: string;
  encounter_id: string | null;
  modality: string | null;
  body_site: string | null;
  status: string;
  scheduled_at: Date | string | null;
  performed_at: Date | string | null;
}

export interface ImagingOrder {
  id: string;
  serviceRequestId: string;
  patientId: string;
  encounterId: string | null;
  modality: string | null;
  bodySite: string | null;
  status: string;
  scheduledAt: string | null;
  performedAt: string | null;
}

export interface CreateImagingOrderDto {
  serviceRequestId: string;
  patientId: string;
  encounterId?: string | null;
  modality?: string | null;
  bodySite?: string | null;
  status?: string;
  scheduledAt?: string | null;
  performedAt?: string | null;
}

export interface UpdateImagingOrderDto {
  serviceRequestId?: string;
  patientId?: string;
  encounterId?: string | null;
  modality?: string | null;
  bodySite?: string | null;
  status?: string;
  scheduledAt?: string | null;
  performedAt?: string | null;
}

export interface SearchImagingOrdersDto {
  serviceRequestId?: string;
  patientId?: string;
  encounterId?: string;
  modality?: string;
  status?: string;
  scheduledFrom?: string;
  scheduledTo?: string;
  limit?: number;
  offset?: number;
}

export interface ImagingOrderListResult {
  items: ImagingOrder[];
  total: number;
  limit: number;
  offset: number;
}