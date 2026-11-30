import { NextRequest } from 'next/server';

import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import {
  buildPaginatedMeta,
} from '@/lib/pagination';
import { PatientValidationError } from '@/lib/errors';

import { patientService } from './patient.service';
import { patientContactService } from './patient-contact.service';
import { patientPreferenceService } from './patient-preference.service';
import { patientAddressService } from './patient-address.service';
import { patientIdentifierService } from './patient-identifier.service';
import { patientRelativeService } from './patient-relative.service';
import { patientFlagService } from './patient-flag.service';

function patientPagination(req: NextRequest) {
  const rawPage = req.nextUrl.searchParams.get('page');
  const rawLimit = req.nextUrl.searchParams.get('limit');
  const parse = (value: string | null, fallback: number, max: number) => {
    if (!value || !/^\d+$/.test(value)) return fallback;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? Math.min(max, Math.max(1, parsed)) : fallback;
  };
  const page = parse(rawPage, 1, 1_000_000);
  const limit = parse(rawLimit, 20, 100);
  return { page, limit, offset: (page - 1) * limit };
}

async function readPatientJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new PatientValidationError('Request body must contain valid JSON.');
  }
}

function validatePatientId(patientId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(patientId)) {
    throw new PatientValidationError('Patient identifier is invalid.');
  }
}

export class PatientController {
  async registerPatient(
    req: NextRequest
  ) {
    try {
      const auth = await requirePermission(req, PERMISSIONS.PATIENTS.CREATE);

      const body = await readPatientJson(req);

      const patient =
        await patientService.registerPatient(
          auth.organizationId,
          auth.userId,
          body,
          { requirePhone: true }
        );

      return successResponse(
        patient,
        201
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async searchPatients(
    req: NextRequest
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const { limit, offset, page } = patientPagination(req);

      const searchTerm = (req.nextUrl.searchParams.get('q') || '').trim();
      if (searchTerm.length > 120) throw new PatientValidationError('Search text must be 120 characters or fewer.');
      const sexParam = (req.nextUrl.searchParams.get('sex') || '').trim().toLowerCase();
      const sex = sexParam === 'female' || sexParam === 'male' ? sexParam : null;

      const {
        data,
        total,
      } =
        await patientService.search(
          organizationId,
          searchTerm,
          limit,
          offset,
          sex
        );

      const meta =
        buildPaginatedMeta(
          total,
          page,
          limit
        );

      return successResponse(
        data,
        200,
        meta
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getPatientDetails(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;
      validatePatientId(patientId);

      const patient =
        await patientService.getPatientDetails(
          patientId,
          organizationId
        );

      return successResponse(
        patient
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getPatientActivity(req: NextRequest, { params }: { params: Promise<{ patientId: string }> | { patientId: string } }) {
    try {
      const { organizationId } = await requirePermission(req, PERMISSIONS.PATIENTS.READ);
      const { patientId } = await params;
      validatePatientId(patientId);
      return successResponse(await patientService.getPatientActivity(patientId, organizationId));
    } catch (error) {
      return errorResponse(error);
    }
  }

  /** M1: temporary records linked to this patient, with when and why they were linked. */
  async getLinkedRecords(req: NextRequest, { params }: { params: Promise<{ patientId: string }> | { patientId: string } }) {
    try {
      const { organizationId } = await requirePermission(req, PERMISSIONS.PATIENTS.READ);
      const { patientId } = await params;
      validatePatientId(patientId);
      const { query } = await import('@/lib/database');
      const result = await query(`SELECT p.id, p.preferred_name AS temporary_name, p.metadata->>'provisionalCode' AS provisional_code, p.created_at,
          h.occurred_at AS linked_at, h.reason, h.evidence_reference
        FROM hms.patients p
        LEFT JOIN LATERAL (SELECT occurred_at, reason, evidence_reference FROM hms.patient_identity_history
          WHERE patient_id = p.id AND action_type = 'identity_reconciled' ORDER BY occurred_at DESC LIMIT 1) h ON true
        WHERE p.organization_id = $1 AND p.merged_into_patient_id = $2 ORDER BY p.created_at DESC`, [organizationId, patientId]);
      const babies = await query(`SELECT b.id, b.medical_record_number, b.preferred_name, nb.newborn_number, nb.birth_at
        FROM hms.newborn_records nb JOIN hms.patients b ON b.id = nb.newborn_patient_id AND b.organization_id = $1
        WHERE nb.mother_patient_id = $2 ORDER BY nb.birth_at DESC`, [organizationId, patientId]);
      return successResponse({ temporaryRecords: result.rows, babies: babies.rows });
    } catch (error) {
      return errorResponse(error);
    }
  }

  async updatePatient(
    req: NextRequest,
    { params }: { params: Promise<{ patientId: string }> | { patientId: string } },
  ) {
    try {
      const auth = await requirePermission(req, PERMISSIONS.PATIENTS.UPDATE);
      const { patientId } = await params;
      validatePatientId(patientId);
      const body = await readPatientJson(req);
      const patient = await patientService.updatePatient(auth.organizationId, auth.userId, patientId, body);
      return successResponse(patient);
    } catch (error) {
      return errorResponse(error);
    }
  }

  async addContact(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.UPDATE
        );

      const {
        patientId,
      } = await params;

      const body =
        await req.json();

      const contact =
        await patientContactService.addContact(
          patientId,
          organizationId,
          body
        );

      return successResponse(
        contact,
        201
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getContacts(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;

      const contacts =
        await patientContactService.getContacts(
          patientId,
          organizationId
        );

      return successResponse(
        contacts
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async upsertPreferences(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.UPDATE
        );

      const {
        patientId,
      } = await params;

      const body =
        await req.json();

      const preferences =
        await patientPreferenceService.updatePreferences(
          patientId,
          organizationId,
          body
        );

      return successResponse(
        preferences
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getPreferences(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;

      const preferences =
        await patientPreferenceService.getPreferences(
          patientId,
          organizationId
        );

      return successResponse(
        preferences
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async addAddress(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.UPDATE
        );

      const {
        patientId,
      } = await params;

      const body =
        await req.json();

      const address =
        await patientAddressService.addAddress(
          patientId,
          organizationId,
          body
        );

      return successResponse(
        address,
        201
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getAddresses(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;

      const addresses =
        await patientAddressService.getAddresses(
          patientId,
          organizationId
        );

      return successResponse(
        addresses
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async addIdentifier(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.UPDATE
        );

      const {
        patientId,
      } = await params;

      const body =
        await req.json();

      const identifier =
        await patientIdentifierService.addIdentifier(
          patientId,
          organizationId,
          body
        );

      return successResponse(
        identifier,
        201
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getIdentifiers(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;

      const identifiers =
        await patientIdentifierService.getIdentifiers(
          patientId,
          organizationId
        );

      return successResponse(
        identifiers
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async addRelatedPerson(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.UPDATE
        );

      const {
        patientId,
      } = await params;

      const body =
        await req.json();

      const relatedPerson =
        await patientRelativeService.addRelatedPerson(
          patientId,
          organizationId,
          body
        );

      return successResponse(
        relatedPerson,
        201
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getRelatedPeople(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;

      const relatedPeople =
        await patientRelativeService.getRelatedPeople(
          patientId,
          organizationId
        );

      return successResponse(
        relatedPeople
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async addFlag(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.UPDATE
        );

      const {
        patientId,
      } = await params;

      const body =
        await req.json();

      const flag =
        await patientFlagService.addFlag(
          patientId,
          organizationId,
          body
        );

      return successResponse(
        flag,
        201
      );
    } catch (error) {
      return errorResponse(error);
    }
  }

  async getFlags(
    req: NextRequest,
    {
      params,
    }: {
      params:
        | Promise<{
            patientId: string;
          }>
        | {
            patientId: string;
          };
    }
  ) {
    try {
      const { organizationId } =
        await requirePermission(
          req,
          PERMISSIONS.PATIENTS.READ
        );

      const {
        patientId,
      } = await params;

      const flags =
        await patientFlagService.getFlags(
          patientId,
          organizationId
        );

      return successResponse(
        flags
      );
    } catch (error) {
      return errorResponse(error);
    }
  }
}

export const patientController =
  new PatientController();
