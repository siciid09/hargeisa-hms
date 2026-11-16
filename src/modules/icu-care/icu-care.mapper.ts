import type {
  IcuCare,
  IcuCareRow,
} from './icu-care.types';

function mapDate(
  value:
    | Date
    | string
    | null
): string | null {
  if (
    value === null ||
    value === undefined
  ) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapIcuCareRowToDomain(
  row: IcuCareRow
): IcuCare {
  const createdAt =
    mapDate(
      row.created_at
    );

  const updatedAt =
    mapDate(
      row.updated_at
    );

  if (!createdAt) {
    throw new Error(
      'ICU care is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'ICU care is missing updated_at.'
    );
  }

  return {
    id: row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    title:
      row.title,

    description:
      row.description,

    status:
      row.status,

    intent:
      row.intent,

    startsAt:
      mapDate(row.starts_at),

    endsAt:
      mapDate(row.ends_at),

    authorStaffId:
      row.author_staff_id,

    metadata:
      row.metadata ?? {},

    createdAt,

    updatedAt,
  };
}