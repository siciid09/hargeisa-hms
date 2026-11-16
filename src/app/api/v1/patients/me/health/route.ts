import { NextRequest, NextResponse } from 'next/server';

import { getAuthenticatedUserId } from '@/lib/auth';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { errorResponse } from '@/lib/response';
import {
  findPatientForAuthUser,
  getPatientHealthOverview,
} from '@/modules/patient-health/patient-health.repository';

export const dynamic = 'force-dynamic';

const ORGANIZATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const authUserId = await getAuthenticatedUserId(req);
    const requestedOrganizationId = req.headers.get('X-Organization-Id');
    if (
      requestedOrganizationId !== null &&
      !ORGANIZATION_ID_PATTERN.test(requestedOrganizationId)
    ) {
      throw new ValidationError('Invalid organization context.');
    }

    const identity = await findPatientForAuthUser(authUserId);

    if (!identity) {
      return NextResponse.json(
        {
          success: false,
          data: null,
          error: {
            code: 'PATIENT_ACCOUNT_NOT_LINKED',
            message: 'This authenticated account is not linked to a patient record.',
          },
        },
        { status: 404 },
      );
    }

    if (requestedOrganizationId !== null) {
      if (requestedOrganizationId.toLowerCase() !== identity.organizationId.toLowerCase()) {
        throw new ForbiddenError('Patient portal access is limited to the organization linked to this account.');
      }
    }

    const health = await getPatientHealthOverview(
      identity.patientId,
      identity.organizationId,
    );

    if (!health.patient) {
      return NextResponse.json(
        {
          success: false,
          data: null,
          error: {
            code: 'PATIENT_NOT_FOUND',
            message: 'The patient record linked to this account could not be found.',
          },
        },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          patientId: identity.patientId,
          patient: health.patient,
          allergies: health.allergies,
          conditions: health.conditions,
          observations: health.observations,
          medications: health.medications,
          labResults: health.labResults,
          encounters: health.encounters,
          appointments: health.appointments,
          admissions: health.admissions,
          clinicalNotes: health.clinicalNotes,
          summary: {
            allergyCount: health.allergies.length,
            conditionCount: health.conditions.length,
            observationCount: health.observations.length,
            medicationCount: health.medications.length,
            labResultCount: health.labResults.length,
            encounterCount: health.encounters.length,
            appointmentCount: health.appointments.length,
            admissionCount: health.admissions.length,
            clinicalNoteCount: health.clinicalNotes.length,
          },
        },
        error: null,
      },
      { status: 200 },
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
