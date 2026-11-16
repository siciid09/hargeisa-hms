import type {
  ImagingReport,
  ImagingReportRow,
} from './imaging-report.types';

function mapDateTime(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapImagingReportRowToDomain(
  row: ImagingReportRow
): ImagingReport {
  return {
    id: row.id,
    imagingOrderId:
      row.imaging_order_id,
    patientId:
      row.patient_id,
    encounterId:
      row.encounter_id,
    radiologistStaffId:
      row.radiologist_staff_id,
    findings:
      row.findings,
    impression:
      row.impression,
    status:
      row.status,
    issuedAt:
      mapDateTime(row.issued_at),
    verifiedAt:
      mapDateTime(row.verified_at),
    metadata:
      row.metadata ?? {},
  };
}