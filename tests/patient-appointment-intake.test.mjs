import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

const organizationId = 'a1000000-0000-4000-8000-000000000001';
const otherOrganizationId = 'a1000000-0000-4000-8000-000000000002';
const authUserId = 'a2000000-0000-4000-8000-000000000001';
const appUserId = 'a3000000-0000-4000-8000-000000000001';
const facilityId = 'a4000000-0000-4000-8000-000000000001';
const departmentId = 'a5000000-0000-4000-8000-000000000001';
const providerStaffId = 'a6000000-0000-4000-8000-000000000001';
const locationId = null;
const patientId = 'a7000000-0000-4000-8000-000000000001';
const appointmentId = 'a8000000-0000-4000-8000-000000000001';
const scheduledStart = '2099-05-06T10:00:00.000Z';
const scheduledEnd = '2099-05-06T10:30:00.000Z';

const state = {
  permissions: new Set(),
  organizationMember: true,
  patientBelongsToOrganization: true,
  slotMatches: true,
  calls: [],
  patientRow: null,
  appointmentRow: null,
};

function reset(overrides = {}) {
  state.permissions = new Set();
  state.organizationMember = true;
  state.patientBelongsToOrganization = true;
  state.slotMatches = true;
  state.calls = [];
  state.patientRow = null;
  state.appointmentRow = null;
  Object.assign(state, overrides);
}

function sourceUrl(relativePath) {
  return pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
}

const syntheticPatientRow = (data) => ({
  id: patientId,
  organization_id: data.organization_id,
  medical_record_number: 'MRN-SYNTHETIC-0001',
  first_name: data.first_name,
  middle_name: data.middle_name ?? null,
  last_name: data.last_name ?? null,
  preferred_name: data.preferred_name ?? null,
  sex_at_birth: data.sex_at_birth ?? null,
  gender_identity: data.gender_identity ?? null,
  date_of_birth: data.date_of_birth ? new Date(`${data.date_of_birth}T00:00:00.000Z`) : null,
  date_of_birth_estimated: data.date_of_birth_estimated ?? false,
  marital_status: data.marital_status ?? null,
  nationality: data.nationality ?? null,
  occupation: data.occupation ?? null,
  preferred_language: data.preferred_language ?? null,
  blood_group: data.blood_group ?? null,
  rhesus_factor: data.rhesus_factor ?? null,
  status: 'active',
  created_at: new Date('2040-01-01T00:00:00.000Z'),
  updated_at: new Date('2040-01-01T00:00:00.000Z'),
});

function syntheticAppointmentRow(data, createdBy) {
  return {
    id: appointmentId,
    facility_id: data.facilityId,
    patient_id: data.patientId,
    department_id: data.departmentId,
    provider_staff_id: data.providerStaffId,
    location_id: data.locationId ?? null,
    appointment_type: data.appointmentType ?? null,
    service_code: data.serviceCode ?? null,
    reason: data.reason ?? null,
    status: data.status ?? 'booked',
    priority: data.priority ?? null,
    scheduled_start: data.scheduledStart,
    scheduled_end: data.scheduledEnd,
    arrived_at: null,
    checked_in_at: null,
    cancelled_at: null,
    cancellation_reason: null,
    created_by: createdBy,
    metadata: { ...(data.metadata ?? {}), appointmentReference: 'APT-SYN-0001' },
    created_at: '2040-01-01T00:00:00.000Z',
    updated_at: '2040-01-01T00:00:00.000Z',
    patient_name: 'Synthetic Intake Patient',
    patient_medical_record_number: 'MRN-SYNTHETIC-0001',
    provider_name: 'Synthetic Provider',
    department_name: 'Synthetic Department',
    facility_name: 'Synthetic Facility',
    location_name: null,
    patient_phone: null,
    patient_email: null,
    provider_professional_title: null,
  };
}

mock.module(sourceUrl('src/lib/auth.ts'), {
  namedExports: {
    getAuthContext: async () => ({
      userId: authUserId,
      organizationId,
      organizationName: 'Synthetic Intake Organization',
      role: 'synthetic_intake_tester',
      roleName: 'Synthetic Intake Tester',
    }),
  },
});

mock.module(sourceUrl('src/modules/rbac/authorization.repository.ts'), {
  namedExports: {
    userBelongsToOrganization: async (requestedUserId, requestedOrganizationId) => (
      requestedUserId === authUserId
      && requestedOrganizationId === organizationId
      && state.organizationMember
    ),
    checkUserPermission: async (requestedUserId, requestedOrganizationId, permission, requestedFacilityId, requestedDepartmentId) => {
      state.calls.push({
        type: 'permission-check',
        userId: requestedUserId,
        organizationId: requestedOrganizationId,
        permission,
        facilityId: requestedFacilityId,
        departmentId: requestedDepartmentId,
      });
      if (requestedUserId !== authUserId
        || requestedOrganizationId !== organizationId
        || !state.organizationMember
        || !state.permissions.has(permission)) return [];
      return [{ role_id: 'synthetic-active-role' }];
    },
  },
});

mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: {
    transaction: async (callback) => {
      state.calls.push({ type: 'transaction' });
      return callback({ syntheticTransactionClient: true });
    },
    query: async () => ({ rows: [], rowCount: 0 }),
  },
});

mock.module(sourceUrl('src/lib/response.ts'), {
  namedExports: {
    successResponse: (data, status = 200, meta) => new Response(JSON.stringify({ success: true, data, ...(meta ? { meta } : {}) }), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
    errorResponse: (error) => new Response(JSON.stringify({
      success: false,
      error: { message: error.message, code: error.name, ...(error.details ? { details: error.details } : {}) },
    }), {
      status: error.statusCode ?? 500,
      headers: { 'content-type': 'application/json' },
    }),
  },
});

mock.module(sourceUrl('src/modules/patients/patient.repository.ts'), {
  namedExports: {
    patientRepository: {
      generateSequenceNumber: async (requestedOrganizationId, sequenceKey) => {
        state.calls.push({ type: 'generate-mrn', organizationId: requestedOrganizationId, sequenceKey });
        return 'MRN-SYNTHETIC-0001';
      },
      createPatient: async (data) => {
        state.calls.push({ type: 'create-patient', data });
        state.patientRow = syntheticPatientRow(data);
        return state.patientRow;
      },
      findAppUserIdByAuthUserId: async (requestedAuthUserId) => {
        state.calls.push({ type: 'resolve-patient-actor', authUserId: requestedAuthUserId });
        return requestedAuthUserId === authUserId ? appUserId : null;
      },
      writePatientAuditLog: async (_client, event) => {
        state.calls.push({ type: 'patient-audit', event });
      },
      addContact: async () => null,
      addAddress: async () => null,
      addRelatedPerson: async () => null,
    },
  },
});

mock.module(sourceUrl('src/modules/appointments/appointment.repository.ts'), {
  namedExports: {
    acquireProviderAppointmentLock: async (requestedOrganizationId, requestedStaffId) => {
      state.calls.push({ type: 'provider-lock', organizationId: requestedOrganizationId, staffId: requestedStaffId });
    },
    facilityBelongsToOrganization: async (requestedFacilityId, requestedOrganizationId) => (
      requestedFacilityId === facilityId && requestedOrganizationId === organizationId
    ),
    patientBelongsToOrganization: async (requestedPatientId, requestedOrganizationId) => (
      state.patientBelongsToOrganization
      && requestedPatientId === patientId
      && requestedOrganizationId === organizationId
    ),
    departmentBelongsToFacility: async (requestedDepartmentId, requestedFacilityId, requestedOrganizationId) => (
      requestedDepartmentId === departmentId
      && requestedFacilityId === facilityId
      && requestedOrganizationId === organizationId
    ),
    staffBelongsToOrganization: async (requestedStaffId, requestedOrganizationId) => (
      requestedStaffId === providerStaffId && requestedOrganizationId === organizationId
    ),
    locationBelongsToFacility: async (requestedLocationId, requestedFacilityId, requestedOrganizationId) => (
      requestedLocationId === locationId
      && requestedFacilityId === facilityId
      && requestedOrganizationId === organizationId
    ),
    findAvailability: async (requestedOrganizationId, requestedStaffId, requestedFacilityId, requestedDepartmentId, requestedDate, excludeAppointmentId) => {
      state.calls.push({
        type: 'availability-check',
        organizationId: requestedOrganizationId,
        staffId: requestedStaffId,
        facilityId: requestedFacilityId,
        departmentId: requestedDepartmentId,
        date: requestedDate,
        excludeAppointmentId,
      });
      return {
        scheduleCount: 1,
        slots: state.slotMatches
          ? [{ start: scheduledStart, end: scheduledEnd, locationId }]
          : [{ start: '2099-05-06T11:00:00.000Z', end: '2099-05-06T11:30:00.000Z', locationId }],
      };
    },
    findAppUserIdByAuthUserId: async (requestedAuthUserId) => (
      requestedAuthUserId === authUserId ? appUserId : null
    ),
    nextAppointmentReference: async (requestedOrganizationId, requestedFacilityId) => {
      assert.equal(requestedOrganizationId, organizationId);
      assert.equal(requestedFacilityId, facilityId);
      return 'APT-SYN-0001';
    },
    createAppointment: async (data, createdBy) => {
      state.calls.push({ type: 'create-appointment', data, createdBy });
      state.appointmentRow = syntheticAppointmentRow(data, createdBy);
      return state.appointmentRow;
    },
    writeAppointmentAuditLog: async (_client, event) => {
      state.calls.push({ type: 'appointment-audit', event });
    },
    findAppointmentById: async (requestedAppointmentId, requestedOrganizationId) => (
      requestedAppointmentId === appointmentId && requestedOrganizationId === organizationId
        ? state.appointmentRow
        : null
    ),
  },
});

const patientRoute = await import('../src/app/api/v1/patients/route.ts');
const appointmentRoute = await import('../src/app/api/v1/appointments/route.ts');
const { CreatePatientManagementSchema } = await import('../src/modules/patients/patient.validation.ts');
const { createAppointmentSchema } = await import('../src/modules/appointments/appointment.validation.ts');

function jsonRequest(url, body) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-organization-id': otherOrganizationId },
    body: JSON.stringify(body),
  });
}

const appointmentPayload = (registeredPatientId = patientId) => ({
  facilityId,
  patientId: registeredPatientId,
  departmentId,
  providerStaffId,
  locationId,
  appointmentType: 'first_visit',
  reason: 'AUTOMATED TEST FIXTURE ONLY',
  scheduledStart,
  scheduledEnd,
  scheduledDate: '2099-05-06',
});

async function responseBody(response) {
  return response.json();
}

test('synthetic patient registration can proceed to an organization-scoped appointment booking', async () => {
  reset({ permissions: new Set(['patients.create', 'appointments.create']) });

  const patientResponse = await patientRoute.POST(jsonRequest('http://localhost/api/v1/patients', {
    first_name: 'Synthetic Intake Patient',
    no_phone_reason: 'Synthetic patient',
  }));
  const patientBody = await responseBody(patientResponse);
  assert.equal(patientResponse.status, 201);
  assert.equal(patientBody.data.medical_record_number, 'MRN-SYNTHETIC-0001');
  assert.equal(state.patientRow.organization_id, organizationId);
  assert.ok(state.calls.some((call) => call.type === 'patient-audit' && call.event.organizationId === organizationId));

  const bookingResponse = await appointmentRoute.POST(jsonRequest('http://localhost/api/v1/appointments', {
    ...appointmentPayload(patientBody.data.id),
    organizationId: otherOrganizationId,
    userId: 'attacker-controlled-user',
  }));
  const bookingBody = await responseBody(bookingResponse);
  assert.equal(bookingResponse.status, 201);
  assert.equal(bookingBody.data.patientId, patientBody.data.id);
  assert.equal(bookingBody.data.status, 'booked');

  const bookingCheck = state.calls.find((call) => call.type === 'permission-check' && call.permission === 'appointments.create');
  assert.deepEqual({
    userId: bookingCheck.userId,
    organizationId: bookingCheck.organizationId,
    facilityId: bookingCheck.facilityId,
    departmentId: bookingCheck.departmentId,
  }, { userId: authUserId, organizationId, facilityId, departmentId });
  const createCall = state.calls.find((call) => call.type === 'create-appointment');
  assert.equal(createCall.data.patientId, patientBody.data.id);
  assert.equal(createCall.createdBy, appUserId);
  const availabilityCheck = state.calls.find((call) => call.type === 'availability-check');
  assert.deepEqual({
    organizationId: availabilityCheck.organizationId,
    staffId: availabilityCheck.staffId,
    facilityId: availabilityCheck.facilityId,
    departmentId: availabilityCheck.departmentId,
  }, { organizationId, staffId: providerStaffId, facilityId, departmentId });
  assert.ok(state.calls.some((call) => call.type === 'appointment-audit' && call.event.organizationId === organizationId));
});

test('registration needs a phone, or a reason why there is none (owner decision 2026-11-30)', async () => {
  reset({ permissions: new Set(['patients.create']) });
  for (const extra of [{}, { no_phone_reason: 'x' }, { contacts: [{ contact_type: 'email', contact_value: 'a@example.com' }] }]) {
    const refused = await patientRoute.POST(jsonRequest('http://localhost/api/v1/patients', { first_name: 'Synthetic Patient', ...extra }));
    assert.equal(refused.status, 422);
    assert.match((await responseBody(refused)).error.message, /Enter the phone number/);
  }
  assert.equal(state.calls.some((call) => call.type === 'create-patient'), false);
});

test('patient registration rejects invalid or caller-supplied identity fields before repository writes', async () => {
  reset({ permissions: new Set(['patients.create']) });

  const invalidNameResponse = await patientRoute.POST(jsonRequest('http://localhost/api/v1/patients', { first_name: '  ' }));
  assert.equal(invalidNameResponse.status, 422);
  assert.equal(state.calls.some((call) => call.type === 'create-patient'), false);

  const spoofedIdentityResponse = await patientRoute.POST(jsonRequest('http://localhost/api/v1/patients', {
    first_name: 'Synthetic Patient',
    organization_id: otherOrganizationId,
    medical_record_number: 'CALLER-CHOSEN-MRN',
  }));
  assert.equal(spoofedIdentityResponse.status, 422);
  assert.equal(state.calls.some((call) => call.type === 'create-patient'), false);
  assert.equal(CreatePatientManagementSchema.safeParse({ first_name: 'Synthetic Patient', organization_id: otherOrganizationId }).success, false);
});

test('missing patient or appointment create permission rejects requests before service work', async () => {
  reset();
  const patientResponse = await patientRoute.POST(jsonRequest('http://localhost/api/v1/patients', { first_name: 'Synthetic Patient' }));
  assert.equal(patientResponse.status, 403);
  assert.equal(state.calls.some((call) => call.type === 'generate-mrn' || call.type === 'create-patient'), false);

  const appointmentResponse = await appointmentRoute.POST(jsonRequest('http://localhost/api/v1/appointments', appointmentPayload()));
  assert.equal(appointmentResponse.status, 403);
  assert.equal(state.calls.some((call) => call.type === 'provider-lock' || call.type === 'create-appointment'), false);
  const appointmentPermissionCheck = state.calls.find((call) => call.permission === 'appointments.create');
  assert.deepEqual([appointmentPermissionCheck.userId, appointmentPermissionCheck.organizationId, appointmentPermissionCheck.facilityId, appointmentPermissionCheck.departmentId], [authUserId, organizationId, facilityId, departmentId]);
});

test('appointment booking rejects invalid intervals before authorization or writes', async () => {
  reset({ permissions: new Set(['appointments.create']) });
  const invalid = { ...appointmentPayload(), scheduledEnd: scheduledStart };
  assert.equal(createAppointmentSchema.safeParse(invalid).success, false);

  const response = await appointmentRoute.POST(jsonRequest('http://localhost/api/v1/appointments', invalid));
  assert.equal(response.status, 400);
  assert.equal(state.calls.some((call) => call.type === 'permission-check' || call.type === 'provider-lock' || call.type === 'create-appointment'), false);
});

test('appointment booking rejects a patient outside the authenticated organization without creating an appointment', async () => {
  reset({ permissions: new Set(['appointments.create']), patientBelongsToOrganization: false });
  const response = await appointmentRoute.POST(jsonRequest('http://localhost/api/v1/appointments', appointmentPayload('a7000000-0000-4000-8000-000000000099')));
  assert.equal(response.status, 404);
  assert.equal(state.calls.some((call) => call.type === 'create-appointment' || call.type === 'appointment-audit'), false);
});

test('appointment booking rejects a slot that became unavailable before creation', async () => {
  reset({ permissions: new Set(['appointments.create']), slotMatches: false });
  const response = await appointmentRoute.POST(jsonRequest('http://localhost/api/v1/appointments', appointmentPayload()));
  assert.equal(response.status, 409);
  assert.equal(state.calls.some((call) => call.type === 'create-appointment' || call.type === 'appointment-audit'), false);
});

