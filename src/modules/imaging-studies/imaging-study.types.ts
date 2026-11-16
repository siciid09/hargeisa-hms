/**
 * 15C — Imaging Studies
 * Strictly based on hms.imaging_studies.
 */

export interface ImagingStudyRow {
  id: string;
  imaging_order_id: string;
  patient_id: string;
  accession_number: string | null;
  study_instance_uid: string | null;
  modality: string | null;
  study_date: Date | string | null;
  external_pacs_url: string | null;
  storage_reference: string | null;
  metadata: Record<string, unknown>;
}

export interface ImagingStudy {
  id: string;
  imagingOrderId: string;
  patientId: string;
  accessionNumber: string | null;
  studyInstanceUid: string | null;
  modality: string | null;
  studyDate: string | null;
  externalPacsUrl: string | null;
  storageReference: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateImagingStudyDto {
  imagingOrderId: string;
  patientId: string;
  accessionNumber?: string | null;
  studyInstanceUid?: string | null;
  modality?: string | null;
  studyDate?: string | null;
  externalPacsUrl?: string | null;
  storageReference?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateImagingStudyDto {
  imagingOrderId?: string;
  patientId?: string;
  accessionNumber?: string | null;
  studyInstanceUid?: string | null;
  modality?: string | null;
  studyDate?: string | null;
  externalPacsUrl?: string | null;
  storageReference?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchImagingStudiesDto {
  imagingOrderId?: string;
  patientId?: string;
  accessionNumber?: string;
  studyInstanceUid?: string;
  modality?: string;
  limit?: number;
  offset?: number;
}

export interface ImagingStudyListResult {
  items: ImagingStudy[];
  total: number;
  limit: number;
  offset: number;
}