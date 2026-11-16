export function medicationAdministrationReasonPayload(
  value: FormDataEntryValue | null,
): { notGivenReason?: string } {
  const reason = typeof value === 'string' ? value.trim() : '';
  return reason ? { notGivenReason: reason } : {};
}

export type MedicationAdministrationField =
  | 'medicationRequestId'
  | 'status'
  | 'scheduledAt'
  | 'administeredAt'
  | 'doseQuantity'
  | 'doseUnit'
  | 'reason'
  | 'note';

export type MedicationAdministrationFieldErrors = Partial<
  Record<MedicationAdministrationField, string>
>;

export type MedicationAdministrationFormValues = {
  medicationRequestId: string;
  scheduledAt: string;
  administeredAt: string;
  doseQuantity: string;
  doseUnit: string;
  status: string;
  reason: string;
  note: string;
};

const reasonRequiredStatuses = new Set(['not_given', 'held', 'refused', 'cancelled']);
const administeredStatuses = new Set(['completed', 'partial']);
const medicationStatuses = new Set(['completed', 'not_given', 'held', 'refused', 'partial', 'cancelled']);

/** Mirrors the create-service/schema rules for the Nursing medication form. */
export function validateMedicationAdministrationForm(
  values: MedicationAdministrationFormValues,
): MedicationAdministrationFieldErrors {
  const errors: MedicationAdministrationFieldErrors = {};
  const status = values.status || 'completed';
  const reason = values.reason.trim();
  const doseText = values.doseQuantity.trim();

  if (!values.medicationRequestId) errors.medicationRequestId = 'Choose an active medication order.';
  if (!medicationStatuses.has(status)) errors.status = 'Choose a valid medication administration status.';
  if (values.medicationRequestId && !values.scheduledAt) {
    errors.scheduledAt = 'A scheduled dose time is required when administration is linked to an order.';
  }
  if (values.scheduledAt && Number.isNaN(Date.parse(values.scheduledAt))) {
    errors.scheduledAt = 'Enter a valid scheduled dose time.';
  }
  if (values.administeredAt && Number.isNaN(Date.parse(values.administeredAt))) {
    errors.administeredAt = 'Enter a valid administration time.';
  }
  if (administeredStatuses.has(status) && values.administeredAt && !errors.administeredAt) {
    const administeredAt = Date.parse(values.administeredAt);
    const scheduledAt = Date.parse(values.scheduledAt);
    if (values.scheduledAt && !Number.isNaN(scheduledAt) && administeredAt < scheduledAt) {
      errors.administeredAt = 'Administration time cannot precede the scheduled dose time.';
    } else if (administeredAt > Date.now()) {
      errors.administeredAt = 'Administration time cannot be in the future.';
    }
  }

  if (administeredStatuses.has(status)) {
    const quantity = doseText === '' ? Number.NaN : Number(doseText);
    if (doseText === '') errors.doseQuantity = 'Record the administered dose.';
    else if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.doseQuantity = 'Enter a positive administered dose.';
    }
  } else if (doseText !== '') {
    const quantity = Number(doseText);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.doseQuantity = 'Enter a positive administered dose.';
    }
  }

  if (reasonRequiredStatuses.has(status) && !reason) {
    errors.reason = 'A reason is required for a dose that was not administered.';
  } else if (!reasonRequiredStatuses.has(status) && reason) {
    errors.reason = 'notGivenReason can only be provided when medication was not fully administered.';
  }
  if (reason.length > 2000) errors.reason = 'Reason cannot exceed 2000 characters.';
  if (values.doseUnit.trim().length > 100) errors.doseUnit = 'Dose unit cannot exceed 100 characters.';
  if (values.note.trim().length > 4000) errors.note = 'Note cannot exceed 4000 characters.';

  return errors;
}

const apiFieldNames: Record<string, MedicationAdministrationField> = {
  medicationRequestId: 'medicationRequestId',
  status: 'status',
  scheduledAt: 'scheduledAt',
  administeredAt: 'administeredAt',
  doseQuantity: 'doseQuantity',
  doseUnit: 'doseUnit',
  notGivenReason: 'reason',
  reason: 'reason',
  note: 'note',
};

export function mapMedicationAdministrationApiError(
  details: unknown,
  fallbackMessage: string,
): { fieldErrors: MedicationAdministrationFieldErrors; generalError: string } {
  const fieldErrors: MedicationAdministrationFieldErrors = {};
  const issues = Array.isArray(details)
    ? details
    : typeof details === 'object' && details !== null && Array.isArray((details as { issues?: unknown }).issues)
      ? (details as { issues: unknown[] }).issues
      : [];
  const unmappedMessages: string[] = [];
  let hasUnmappedIssue = false;

  for (const issue of issues) {
    if (typeof issue !== 'object' || issue === null) {
      hasUnmappedIssue = true;
      continue;
    }
    const value = issue as { path?: unknown; message?: unknown };
    const message = typeof value.message === 'string' ? value.message : '';
    const path = Array.isArray(value.path) ? value.path : [];
    const field = typeof path[0] === 'string' ? apiFieldNames[path[0]] : undefined;
    if (field && message) fieldErrors[field] ??= message;
    else {
      hasUnmappedIssue = true;
      if (message) unmappedMessages.push(message);
    }
  }

  return {
    fieldErrors,
    generalError: unmappedMessages.length
      ? unmappedMessages.join(' ')
      : issues.length === 0 || hasUnmappedIssue || Object.keys(fieldErrors).length === 0
        ? fallbackMessage
        : '',
  };
}
