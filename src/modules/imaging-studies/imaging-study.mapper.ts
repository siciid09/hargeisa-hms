import type {
  ImagingStudy,
  ImagingStudyRow,
} from './imaging-study.types';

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

export function mapImagingStudyRowToDomain(
  row: ImagingStudyRow
): ImagingStudy {
  return {
    id: row.id,
    imagingOrderId:
      row.imaging_order_id,
    patientId:
      row.patient_id,
    accessionNumber:
      row.accession_number,
    studyInstanceUid:
      row.study_instance_uid,
    modality:
      row.modality,
    studyDate:
      mapDateTime(row.study_date),
    externalPacsUrl:
      row.external_pacs_url,
    storageReference:
      row.storage_reference,
    metadata:
      row.metadata ?? {},
  };
}