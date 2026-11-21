import type {
  Specimen,
} from './specimen.types';

export interface SpecimenRow {
  id: string;
  patient_id: string;
  patient_name?: string | null;
  medical_record_number?: string | null;
  test_names?: string | null;
  encounter_id: string | null;
  lab_order_id: string | null;
  accession_number: string | null;
  specimen_type: string;
  body_site: string | null;
  collected_by_staff_id: string | null;
  collected_by_staff_name?: string | null;
  collected_at: string | Date | null;
  received_by_staff_id: string | null;
  received_by_staff_name?: string | null;
  received_at: string | Date | null;
  status: string;
  rejection_reason: string | null;
  processing_at?: string | Date | null;
  processing_by_staff_id?: string | null;
  processed_at?: string | Date | null;
  processed_by_staff_id?: string | null;
  rejected_at?: string | Date | null;
  rejected_by_staff_id?: string | null;
  container_type: string | null;
  volume: string | null;
  metadata:
    | Record<string, unknown>
    | null;
}

function toISOStringOrNull(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapSpecimenRowToDomain(
  row: SpecimenRow
): Specimen {
  return {
    id: row.id,

    patientId:
      row.patient_id,

    patientName:
      row.patient_name,

    mrn:
      row.medical_record_number,

    testNames:
      row.test_names ?? null,

    encounterId:
      row.encounter_id,

    labOrderId:
      row.lab_order_id,

    accessionNumber:
      row.accession_number,

    specimenType:
      row.specimen_type,

    bodySite:
      row.body_site,

    collectedByStaffId:
      row.collected_by_staff_id,

    collectedByName:
      row.collected_by_staff_name ?? null,

    collectedAt:
      toISOStringOrNull(
        row.collected_at
      ),

    receivedByStaffId:
      row.received_by_staff_id,

    receivedByName:
      row.received_by_staff_name ?? null,

    receivedAt:
      toISOStringOrNull(
        row.received_at
      ),

    status:
      row.status,

    rejectionReason:
      row.rejection_reason,

    processingAt:
      toISOStringOrNull(row.processing_at ?? null),

    processingByStaffId:
      row.processing_by_staff_id ?? null,

    processedAt:
      toISOStringOrNull(row.processed_at ?? null),

    processedByStaffId:
      row.processed_by_staff_id ?? null,

    rejectedAt:
      toISOStringOrNull(row.rejected_at ?? null),

    rejectedByStaffId:
      row.rejected_by_staff_id ?? null,

    containerType:
      row.container_type,

    volume:
      row.volume,

    metadata:
      row.metadata ?? {},
  };
}
