type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } | string; meta?: { total?: number; page?: number; limit?: number; totalPages?: number } };
type Row = Record<string, unknown>;

export type TransportFacility = { id: string; code: string | null; name: string | null };
export type Ambulance = {
  id: string; facilityId: string; facilityName: string | null; ambulanceCode: string; assetId: string | null; registrationNumber: string | null;
  vehicleType: string | null; make: string | null; model: string | null; year: number | null; capacity: number | null;
  status: string; version: number; isActive: boolean; oxygenAvailable: boolean; ventilatorAvailable: boolean;
  cardiacMonitorAvailable: boolean; defibrillatorAvailable: boolean; notes: string | null;
  currentDispatchId: string | null; currentRequestNumber: string | null; currentTripStatus: string | null; currentPatientName: string | null;
  /** Note 110: active crew members on this ambulance. */
  activeCrewCount?: number;
};
export type TransportRequest = {
  id: string; facilityId: string; requestNumber: string; requestedAt: string; requestSource: string | null; transportType: string | null;
  priority: string | null; reason: string; clinicalInformation: string | null; pickupLocation: string | null;
  destinationLocation: string | null; requestedPickupTime: string | null; oxygenRequired: boolean; ventilatorRequired: boolean;
  medicalEscortRequired: boolean; status: string; version: number; cancellationReason: string | null; patientId: string | null;
  patientTransferId: string | null; patientTransferStatus: string | null;
  patientName: string | null; medicalRecordNumber: string | null; dispatchId: string | null; ambulanceCode: string | null;
  tripId: string | null; tripStatus: string | null;
  callerName: string | null; callerPhone: string | null; pickupLatitude: number | null; pickupLongitude: number | null;
};
export type Dispatch = {
  id: string; requestId: string; ambulanceId: string; dispatchNumber: string; status: string; version: number; requestNumber: string;
  requestStatus: string; ambulanceCode: string; tripId: string | null; tripStatus: string | null;
  patientName: string | null; medicalRecordNumber: string | null; dispatchedAt: string | null;
};
export type Trip = {
  id: string; dispatchId: string; status: string; version: number; requestId: string; requestNumber: string; priority: string | null;
  patientTransferId: string | null; patientTransferStatus: string | null; handoverId: string | null; handoverAcknowledged: boolean | null; handoverReceivedBy: string | null;
  ambulanceId: string; ambulanceCode: string; registrationNumber: string | null; patientName: string | null;
  medicalRecordNumber: string | null; crewName: string | null; pickupLocation: string | null; destinationLocation: string | null;
  startedAt: string | null; pickupArrivalAt: string | null; patientLoadedAt: string | null; departedPickupAt: string | null;
  arrivedDestinationAt: string | null; completedAt: string | null;
};
export type CrewMember = { id: string; version: number; ambulanceId: string; staffId: string; staffName: string | null; employeeNumber: string | null; role: string; isLead: boolean; assignedUntil: string | null;
  phone: string | null; title: string | null; licenseNumber: string | null; licenseExpiryDate: string | null; onDuty: boolean };
export type UsageEntry = { id: string; recordedAt: string; odometerKm: number | null; fuelAdded: number | null; fuelUnit: string | null; reason: string | null; notes: string | null; recordedByName: string | null };
export type EquipmentItem = { id: string; name: string; code: string | null; quantity: number; condition: string | null; lastCheckedAt: string | null; nextCheckAt: string | null; notes: string | null };
export type Handover = { id: string; tripId: string; patientId: string | null; handoverDatetime: string; handedOverBy: string | null; receivedBy: string | null; receivingDepartmentId: string | null; receivingFacilityId: string | null; clinicalSummary: string | null; condition: string | null; vitalSummary: string | null; medicationsGiven: string | null; interventions: string | null; devicesTransferred: string | null; pendingActions: string | null; documentsTransferred: string | null; acknowledgement: boolean; version: number; notes: string | null; createdAt: string };
export type StaffOption = { id: string; employeeNumber: string | null; professionalTitle: string | null; displayName: string | null };
export type PatientOption = { id: string; medicalRecordNumber: string | null; displayName: string | null };
export type Page<T> = { rows: T[]; total: number; limit: number; page: number; totalPages: number };
export type Mutation = { id: string; resourceType: string; status?: string; relatedId?: string };

export class TransportApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'TransportApiError'; }
}

function record(value: unknown): Row | null { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Row : null; }
function string(value: unknown): string | null { return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : null; }
function requiredText(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new TransportApiError(`The transport service omitted required field ${name}.`, 200);
  return value;
}
function number(value: unknown): number | null { if (typeof value === 'number' && Number.isFinite(value)) return value; if (typeof value === 'string' && value.trim()) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null; } return null; }
function requiredBoolean(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new TransportApiError(`The transport service omitted required field ${name}.`, 200);
  return value;
}

async function request<T>(token: string, organizationId: string, path: string, init: RequestInit = {}): Promise<{ data: T; meta?: Envelope<T>['meta'] }> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('X-Organization-Id', organizationId);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  let envelope: Envelope<T>;
  try { envelope = await response.json() as Envelope<T>; }
  catch { throw new TransportApiError('The transport service returned an unreadable response.', response.status); }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    const detail = typeof envelope.error === 'string' ? envelope.error : envelope.error?.message;
    if (response.status === 401) throw new TransportApiError('Your session has expired. Sign in again to continue.', 401);
    if (response.status === 403) throw new TransportApiError('Your account does not have permission to view or change this transport record.', 403);
    throw new TransportApiError(detail || 'The transport request could not be completed.', response.status);
  }
  return { data: envelope.data, meta: envelope.meta };
}

function normalizeList<T>(value: unknown, map: (row: Row) => T): T[] {
  if (!Array.isArray(value)) throw new TransportApiError('The transport service returned an unexpected list response.', 200);
  return value.map((item) => {
    const row = record(item);
    if (!row) throw new TransportApiError('The transport service returned an invalid list item.', 200);
    return map(row);
  });
}

function page<T>(rows: T[], meta?: Envelope<unknown>['meta']): Page<T> {
  if (!meta || !Number.isSafeInteger(meta.total) || !Number.isSafeInteger(meta.limit) || !Number.isSafeInteger(meta.page) || !Number.isSafeInteger(meta.totalPages)) {
    throw new TransportApiError('The transport service omitted pagination metadata.', 200);
  }
  return { rows, total: meta.total!, limit: meta.limit!, page: meta.page!, totalPages: meta.totalPages! };
}

function query(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') params.set(key, String(value));
  return params.toString();
}

const mutationRetryKeys = new Map<string, string>();

async function mutation(token: string, organizationId: string, path: string, method: 'POST' | 'PATCH', body: Record<string, unknown>) {
  const serializedBody = JSON.stringify(body);
  const bytes = new TextEncoder().encode(`${organizationId}:${method}:${path}:${serializedBody}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const storageKey = `ambulance.idempotency.${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  let key = mutationRetryKeys.get(storageKey);
  try { key ??= window.sessionStorage.getItem(storageKey) ?? undefined; } catch { /* Use the in-memory retry key when storage is unavailable. */ }
  if (!key) key = globalThis.crypto.randomUUID();
  mutationRetryKeys.set(storageKey, key);
  try { window.sessionStorage.setItem(storageKey, key); } catch { /* The retry key remains stable for this tab. */ }
  try {
    const { data } = await request<Mutation>(token, organizationId, path, {
      method, headers: { 'Idempotency-Key': key }, body: serializedBody,
    });
    if (!record(data) || typeof data.id !== 'string' || typeof data.resourceType !== 'string') throw new TransportApiError('The transport mutation response could not be verified.', 200);
    mutationRetryKeys.delete(storageKey);
    try { window.sessionStorage.removeItem(storageKey); } catch { /* A verified response retires the key in memory. */ }
    return data;
  } catch (error) {
    if (error instanceof TransportApiError && error.status >= 400 && error.status < 500) {
      mutationRetryKeys.delete(storageKey);
      try { window.sessionStorage.removeItem(storageKey); } catch { /* A corrected command uses a different fingerprint. */ }
    }
    throw error;
  }
}

function normalizeAmbulance(row: Row): Ambulance {
  return {
    id: requiredText(row.id,'id'), facilityId: requiredText(row.facilityId,'facilityId'), facilityName: string(row.facilityName),
    ambulanceCode: requiredText(row.ambulanceCode,'ambulanceCode'), assetId: string(row.assetId), registrationNumber: string(row.registrationNumber),
    vehicleType: string(row.vehicleType), make: string(row.make), model: string(row.model), year: number(row.year), capacity: number(row.capacity),
    status: requiredText(row.status,'status'), version: number(row.version) ?? 0, isActive: requiredBoolean(row.isActive,'isActive'), oxygenAvailable: requiredBoolean(row.oxygenAvailable,'oxygenAvailable'),
    ventilatorAvailable: requiredBoolean(row.ventilatorAvailable,'ventilatorAvailable'), cardiacMonitorAvailable: requiredBoolean(row.cardiacMonitorAvailable,'cardiacMonitorAvailable'),
    defibrillatorAvailable: requiredBoolean(row.defibrillatorAvailable,'defibrillatorAvailable'), notes: string(row.notes), currentDispatchId: string(row.currentDispatchId),
    currentRequestNumber: string(row.currentRequestNumber), currentTripStatus: string(row.currentTripStatus), currentPatientName: string(row.currentPatientName),
  };
}

function normalizeRequest(row: Row): TransportRequest {
  return {
    callerName: string(row.callerName), callerPhone: string(row.callerPhone), pickupLatitude: number(row.pickupLatitude), pickupLongitude: number(row.pickupLongitude),
    id: requiredText(row.id,'id'), facilityId: requiredText(row.facilityId,'facilityId'), requestNumber: requiredText(row.requestNumber,'requestNumber'),
    requestedAt: requiredText(row.requestedAt,'requestedAt'), requestSource: string(row.requestSource), transportType: string(row.transportType),
    priority: string(row.priority), reason: requiredText(row.reason,'reason'), clinicalInformation: string(row.clinicalInformation),
    pickupLocation: string(row.pickupLocation), destinationLocation: string(row.destinationLocation), requestedPickupTime: string(row.requestedPickupTime),
    oxygenRequired: requiredBoolean(row.oxygenRequired,'oxygenRequired'), ventilatorRequired: requiredBoolean(row.ventilatorRequired,'ventilatorRequired'), medicalEscortRequired: requiredBoolean(row.medicalEscortRequired,'medicalEscortRequired'),
    status: requiredText(row.status,'status'), version: number(row.version) ?? 0, cancellationReason: string(row.cancellationReason), patientId: string(row.patientId),
    patientTransferId: string(row.patientTransferId), patientTransferStatus: string(row.patientTransferStatus),
    patientName: string(row.patientName), medicalRecordNumber: string(row.medicalRecordNumber), dispatchId: string(row.dispatchId),
    ambulanceCode: string(row.ambulanceCode), tripId: string(row.tripId), tripStatus: string(row.tripStatus),
  };
}

function normalizeDispatch(row: Row): Dispatch {
  return {
    id: requiredText(row.id,'id'), requestId: requiredText(row.requestId,'requestId'), ambulanceId: requiredText(row.ambulanceId,'ambulanceId'),
    dispatchNumber: requiredText(row.dispatchNumber,'dispatchNumber'), status: requiredText(row.status,'status'), version: number(row.version) ?? 0, requestNumber: requiredText(row.requestNumber,'requestNumber'),
    requestStatus: requiredText(row.requestStatus,'requestStatus'), ambulanceCode: requiredText(row.ambulanceCode,'ambulanceCode'), tripId: string(row.tripId),
    tripStatus: string(row.tripStatus), patientName: string(row.patientName), medicalRecordNumber: string(row.medicalRecordNumber),
    dispatchedAt: string(row.dispatchedAt),
  };
}

function normalizeTrip(row: Row): Trip {
  return {
    id: requiredText(row.id,'id'), dispatchId: requiredText(row.dispatchId,'dispatchId'), status: requiredText(row.status,'status'), version: number(row.version) ?? 0, requestId: requiredText(row.requestId,'requestId'),
    patientTransferId: string(row.patientTransferId), patientTransferStatus: string(row.patientTransferStatus), handoverId: string(row.handoverId),
    handoverAcknowledged: typeof row.handoverAcknowledged === 'boolean' ? row.handoverAcknowledged : null, handoverReceivedBy: string(row.handoverReceivedBy),
    requestNumber: requiredText(row.requestNumber,'requestNumber'), priority: string(row.priority), ambulanceId: requiredText(row.ambulanceId,'ambulanceId'),
    ambulanceCode: requiredText(row.ambulanceCode,'ambulanceCode'), registrationNumber: string(row.registrationNumber), patientName: string(row.patientName),
    medicalRecordNumber: string(row.medicalRecordNumber), crewName: string(row.crewName), pickupLocation: string(row.pickupLocation),
    destinationLocation: string(row.destinationLocation), startedAt: string(row.startedAt), pickupArrivalAt: string(row.pickupArrivalAt),
    patientLoadedAt: string(row.patientLoadedAt), departedPickupAt: string(row.departedPickupAt),
    arrivedDestinationAt: string(row.arrivedDestinationAt), completedAt: string(row.completedAt),
  };
}

export async function getFacilities(token: string, organizationId: string, signal?: AbortSignal): Promise<TransportFacility[]> {
  const result = await request<unknown>(token, organizationId, '/api/v1/ambulance-facilities', { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({ id: requiredText(row.id,'id'), code: string(row.code), name: string(row.name) }));
}

export async function getAmbulances(token: string, organizationId: string, facilityId: string, offset = 0, signal?: AbortSignal): Promise<Page<Ambulance>> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulances?${query({ facilityId, limit: 100, offset })}`, { method: 'GET', signal });
  return page(normalizeList(result.data, normalizeAmbulance), result.meta);
}

export async function getRequests(token: string, organizationId: string, facilityId: string, offset = 0, signal?: AbortSignal): Promise<Page<TransportRequest>> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulance-requests?${query({ facilityId, limit: 100, offset })}`, { method: 'GET', signal });
  return page(normalizeList(result.data, normalizeRequest), result.meta);
}

export async function getDispatches(token: string, organizationId: string, facilityId: string, offset = 0, signal?: AbortSignal): Promise<Page<Dispatch>> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulance-dispatches?${query({ facilityId, limit: 100, offset })}`, { method: 'GET', signal });
  return page(normalizeList(result.data, normalizeDispatch), result.meta);
}

export async function getTrips(token: string, organizationId: string, facilityId: string, offset = 0, signal?: AbortSignal): Promise<Page<Trip>> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulance-transports?${query({ facilityId, limit: 100, offset })}`, { method: 'GET', signal });
  return page(normalizeList(result.data, normalizeTrip), result.meta);
}

export async function getCrew(token: string, organizationId: string, ambulanceId: string, signal?: AbortSignal): Promise<CrewMember[]> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/crew`, { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({ id: requiredText(row.id,'id'), version: number(row.version) ?? 0, ambulanceId: requiredText(row.ambulanceId,'ambulanceId'), staffId: requiredText(row.staffId,'staffId'), staffName: string(row.staffName), employeeNumber: string(row.employeeNumber), phone: string(row.phone), title: string(row.title), licenseNumber: string(row.licenseNumber), licenseExpiryDate: string(row.licenseExpiryDate), onDuty: row.onDuty !== false, role: requiredText(row.role,'role'), isLead: requiredBoolean(row.isLead,'isLead'), assignedUntil: string(row.assignedUntil) }));
}

export async function searchStaff(token: string, organizationId: string, facilityId: string, search: string, signal?: AbortSignal): Promise<StaffOption[]> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulance-staff?${query({ facilityId, search })}`, { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({ id: requiredText(row.id,'id'), employeeNumber: string(row.employeeNumber), professionalTitle: string(row.professionalTitle), displayName: string(row.displayName) }));
}

export async function searchPatients(token: string, organizationId: string, facilityId: string, search: string, signal?: AbortSignal): Promise<PatientOption[]> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulance-patients?${query({ facilityId, search })}`, { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({ id: requiredText(row.id,'id'), medicalRecordNumber: string(row.medicalRecordNumber), displayName: string(row.displayName) }));
}

export async function getHandovers(token: string, organizationId: string, tripId: string, signal?: AbortSignal): Promise<Handover[]> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulance-transports/${encodeURIComponent(tripId)}/handovers`, { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({
    id: requiredText(row.id,'id'), tripId: requiredText(row.tripId,'tripId'), patientId: string(row.patientId),
    handoverDatetime: requiredText(row.handoverDatetime,'handoverDatetime'), handedOverBy: string(row.handedOverBy), receivedBy: string(row.receivedBy),
    receivingDepartmentId: string(row.receivingDepartmentId), receivingFacilityId: string(row.receivingFacilityId), clinicalSummary: string(row.clinicalSummary),
    condition: string(row.condition), vitalSummary: string(row.vitalSummary), medicationsGiven: string(row.medicationsGiven), interventions: string(row.interventions),
    devicesTransferred: string(row.devicesTransferred), pendingActions: string(row.pendingActions), documentsTransferred: string(row.documentsTransferred),
    acknowledgement: requiredBoolean(row.acknowledgement,'acknowledgement'), version: number(row.version) ?? 0, notes: string(row.notes),
    createdAt: requiredText(row.createdAt,'createdAt'),
  }));
}

export function createRequest(token: string, organizationId: string, body: Record<string, unknown>) { return mutation(token, organizationId, '/api/v1/ambulance-requests', 'POST', body); }
export function cancelRequest(token: string, organizationId: string, requestId: string, cancellationReason: string, expectedVersion: number) { return mutation(token, organizationId, `/api/v1/ambulance-requests/${encodeURIComponent(requestId)}`, 'PATCH', { action: 'cancel', cancellationReason, expectedVersion }); }
export function dispatchRequest(token: string, organizationId: string, requestId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulance-requests/${encodeURIComponent(requestId)}/dispatch`, 'POST', body); }
export function actOnTrip(token: string, organizationId: string, tripId: string, action: string, expectedVersion: number) { return mutation(token, organizationId, `/api/v1/ambulance-transports/${encodeURIComponent(tripId)}`, 'PATCH', { action, expectedVersion }); }
export function createAmbulance(token: string, organizationId: string, body: Record<string, unknown>) { return mutation(token, organizationId, '/api/v1/ambulances', 'POST', body); }
export function updateAmbulance(token: string, organizationId: string, ambulanceId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}`, 'PATCH', body); }
export function assignCrew(token: string, organizationId: string, ambulanceId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/crew`, 'POST', body); }
export function endCrew(token: string, organizationId: string, assignmentId: string, expectedVersion: number, ambulanceExpectedVersion: number) { return mutation(token, organizationId, `/api/v1/ambulance-crew-assignments/${encodeURIComponent(assignmentId)}`, 'PATCH', { expectedVersion, ambulanceExpectedVersion }); }
export function recordCheck(token: string, organizationId: string, ambulanceId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/checks`, 'POST', body); }
export function createHandover(token: string, organizationId: string, tripId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulance-transports/${encodeURIComponent(tripId)}/handovers`, 'POST', body); }
export function acknowledgeHandover(token: string, organizationId: string, tripId: string, handoverId: string, expectedVersion: number) { return mutation(token, organizationId, `/api/v1/ambulance-transports/${encodeURIComponent(tripId)}/handovers/${encodeURIComponent(handoverId)}/acknowledge`, 'POST', { expectedVersion }); }

// Fuel / trip log and equipment (backlog 2026-11-21 item 8).
export async function getUsage(token: string, organizationId: string, ambulanceId: string, signal?: AbortSignal): Promise<UsageEntry[]> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/usage?limit=20`, { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({ id: requiredText(row.id,'id'), recordedAt: requiredText(row.recordedAt,'recordedAt'), odometerKm: number(row.odometerKm), fuelAdded: number(row.fuelAdded), fuelUnit: string(row.fuelUnit), reason: string(row.reason), notes: string(row.notes), recordedByName: string(row.recordedByName) }));
}
export function recordUsage(token: string, organizationId: string, ambulanceId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/usage`, 'POST', body); }
export async function getEquipment(token: string, organizationId: string, ambulanceId: string, signal?: AbortSignal): Promise<EquipmentItem[]> {
  const result = await request<unknown>(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/equipment`, { method: 'GET', signal });
  return normalizeList(result.data, (row) => ({ id: requiredText(row.id,'id'), name: requiredText(row.name,'name'), code: string(row.code), quantity: number(row.quantity) ?? 1, condition: string(row.condition), lastCheckedAt: string(row.lastCheckedAt), nextCheckAt: string(row.nextCheckAt), notes: string(row.notes) }));
}
export function saveEquipment(token: string, organizationId: string, ambulanceId: string, body: Record<string, unknown>) { return mutation(token, organizationId, `/api/v1/ambulances/${encodeURIComponent(ambulanceId)}/equipment`, 'POST', body); }
