type RadiologyEnvelope<T> = {
  success?: boolean;
  data?: T;
  error?: { message?: string; details?: unknown };
};

export class RadiologyApiError extends Error {
  constructor(message: string, readonly fieldErrors: Record<string, string[]> = {}) {
    super(message);
    this.name = 'RadiologyApiError';
  }
}

function readFieldErrors(details: unknown): Record<string, string[]> {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
  const fieldErrors = (details as { fieldErrors?: unknown }).fieldErrors;
  if (!fieldErrors || typeof fieldErrors !== 'object' || Array.isArray(fieldErrors)) return {};
  return Object.fromEntries(Object.entries(fieldErrors).flatMap(([field, messages]) => {
    if (!Array.isArray(messages)) return [];
    const safeMessages = messages.filter((message): message is string => typeof message === 'string' && message.trim().length > 0);
    return safeMessages.length ? [[field, safeMessages]] : [];
  }));
}

function unexpectedResponseMessage(status: number): string {
  if (status === 403) return 'Your role does not have permission for this action.';
  if (status === 404) return 'The Radiology endpoint or order was not found (HTTP 404).';
  return `The Radiology server returned an unexpected response (HTTP ${status}).`;
}

export async function readRadiologyApiResponse<T>(response: Response): Promise<T> {
  let envelope: RadiologyEnvelope<T>;
  try {
    envelope = await response.json() as RadiologyEnvelope<T>;
  } catch {
    if (!response.ok) throw new Error(unexpectedResponseMessage(response.status));
    throw new Error('The Radiology server returned an invalid response.');
  }

  if (!envelope || typeof envelope !== 'object') {
    throw new Error('The Radiology server returned an invalid response.');
  }
  if (!response.ok || envelope.success !== true || envelope.data === undefined) {
    throw new RadiologyApiError(response.status === 403
      ? unexpectedResponseMessage(response.status)
      : envelope.error?.message || unexpectedResponseMessage(response.status), readFieldErrors(envelope.error?.details));
  }
  return envelope.data;
}
