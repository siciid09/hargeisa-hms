import { transaction } from '@/lib/database';
import { patientRepository } from './patient.repository';
import { CreatePatientManagementSchema, UpdatePatientManagementSchema } from './patient.validation';
import { Patient, CreatePatientDTO, UpdatePatientManagementDTO } from './patient.types';
import { ConflictError, PatientNotFoundError, PatientValidationError, SequenceGenerationError, UnauthorizedError } from '@/lib/errors';
import { mapToPatientDTO } from './patient.mapper'; // <-- IMPORT MAPPER

export class PatientService {
  /** requirePhone: the registration screen (owner decision 2026-11-30). Unknown emergency patients and newborns are exempt. */
  async registerPatient(organizationId: string, authUserId: string, payload: unknown, options: { requirePhone?: boolean } = {}): Promise<Patient> {
    const parseResult = CreatePatientManagementSchema.safeParse(payload);
    
    if (!parseResult.success) {
      throw new PatientValidationError('Review the patient information and correct the highlighted fields.', parseResult.error.format());
    }

    const { contacts, address, emergency_contact: singleEmergencyContact, emergency_contacts: emergencyContactList, clan, no_phone_reason: noPhoneReason, ...patientFields } = parseResult.data;
    const hasPhone = (contacts ?? []).some((contact) => contact.contact_type === 'phone');
    if (options.requirePhone && !hasPhone && (noPhoneReason ?? '').length < 3) {
      throw new PatientValidationError('Enter the phone number, or tick "Patient has no phone" and write a short reason.', { phone: { _errors: ['Enter the phone number.'] } });
    }
    const emergencyContacts = [...(singleEmergencyContact ? [singleEmergencyContact] : []), ...(emergencyContactList ?? [])];

    try {
      return await transaction(async (client) => {
        const mrn = await patientRepository.generateSequenceNumber(organizationId, 'MRN', client);
        if (!mrn) throw new SequenceGenerationError('MRN');

        const dataToInsert: CreatePatientDTO = {
          ...patientFields,
          organization_id: organizationId,
          medical_record_number: mrn,
          middle_name: patientFields.middle_name ?? null,
          last_name: patientFields.last_name ?? null,
          preferred_name: patientFields.preferred_name ?? null,
          sex_at_birth: patientFields.sex_at_birth ?? null,
          gender_identity: patientFields.gender_identity ?? null,
          date_of_birth: patientFields.date_of_birth ?? null,
          date_of_birth_estimated: patientFields.date_of_birth_estimated ?? false,
          marital_status: patientFields.marital_status ?? null,
          nationality: patientFields.nationality ?? null,
          occupation: patientFields.occupation ?? null,
          preferred_language: patientFields.preferred_language ?? null,
          blood_group: patientFields.blood_group ?? null,
          rhesus_factor: patientFields.rhesus_factor ?? null,
          deceased: false,
          deceased_at: null,
          photo_storage_path: null,
          status: 'active',
          merged_into_patient_id: null,
          metadata: { ...(clan ? { clan } : {}), ...(noPhoneReason && !hasPhone ? { noPhoneReason } : {}) },
        };

        const newPatient = await patientRepository.createPatient(dataToInsert, client);
        const savedContacts = [];
        for (const contact of contacts ?? []) {
          const saved = await patientRepository.addContact({
            ...contact,
            patient_id: newPatient.id,
            is_primary: true,
            active: true,
          }, organizationId, client);
          if (!saved) throw new ConflictError('The patient contact could not be saved for this organization.');
          savedContacts.push(saved);
        }

        const hasAddress = address && Object.values(address).some((value) => value !== undefined && value !== null && value !== '');
        const savedAddress = hasAddress ? await patientRepository.addAddress({
          ...address,
          patient_id: newPatient.id,
          address_type: null,
          is_primary: true,
          valid_from: null,
          valid_until: null,
        }, organizationId, client) : null;
        if (hasAddress && !savedAddress) throw new ConflictError('The patient address could not be saved for this organization.');

        const savedEmergencyContacts = [];
        for (const emergencyContact of emergencyContacts) {
          const saved = await patientRepository.addRelatedPerson({
            ...emergencyContact,
            patient_id: newPatient.id,
            address: null,
            is_emergency_contact: true,
            is_guardian: false,
            is_next_of_kin: false,
            active: true,
          }, organizationId, client);
          if (!saved) throw new ConflictError('The emergency contact could not be saved for this organization.');
          savedEmergencyContacts.push(saved);
        }
        const savedEmergencyContact = savedEmergencyContacts[0] ?? null;

        const appUserId = await patientRepository.findAppUserIdByAuthUserId(authUserId, client);
        if (!appUserId) throw new UnauthorizedError('Your application account could not be resolved. Please sign in again.');
        await patientRepository.writePatientAuditLog(client, {
          organizationId,
          appUserId,
          patientId: newPatient.id,
          action: 'PATIENT_REGISTERED',
          oldValues: null,
          newValues: {
            patient: mapToPatientDTO(newPatient),
            contacts: savedContacts,
            address: savedAddress,
            emergencyContact: savedEmergencyContact,
            emergencyContacts: savedEmergencyContacts,
          },
        });
        return mapToPatientDTO(newPatient);
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        throw new ConflictError('A patient record with this organization medical record number already exists. Please retry.');
      }
      throw error;
    }
  }

  async getPatientDetails(patientId: string, organizationId: string): Promise<Patient> {
    const patient = await patientRepository.findPatientById(patientId, organizationId);
    if (!patient) throw new PatientNotFoundError(patientId);
    return mapToPatientDTO(patient); // <-- FIXES TYPE ERROR
  }

  async search(organizationId: string, searchTerm: string, limit: number, offset: number, sex: string | null = null) {
    const result = await patientRepository.searchPatients(organizationId, searchTerm, limit, offset, sex);
    return {
      // primary_phone is shown on the Patients list (design 4a fix 2).
      data: result.data.map((row) => ({ ...mapToPatientDTO(row), primary_phone: (row as { primary_phone?: string | null }).primary_phone ?? null })),
      total: result.total
    };
  }

  async getPatientActivity(patientId: string, organizationId: string) {
    const patient = await patientRepository.findPatientById(patientId, organizationId);
    if (!patient) throw new PatientNotFoundError(patientId);
    const rows = await patientRepository.getPatientActivity(patientId, organizationId);
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorName: row.actor_name,
      createdAt: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : row.occurred_at,
    }));
  }

  async updatePatient(organizationId: string, authUserId: string, patientId: string, payload: unknown): Promise<Patient> {
    const parseResult = UpdatePatientManagementSchema.safeParse(payload);
    if (!parseResult.success) {
      throw new PatientValidationError('Review the patient information and correct the highlighted fields.', parseResult.error.format());
    }

    const { contacts, address, emergency_contacts: emergencyContacts, ...baseFields } = parseResult.data;
    const updated = await transaction(async (client) => {
      const current = await patientRepository.findPatientById(patientId, organizationId, client);
      if (!current) throw new PatientNotFoundError(patientId);
      const next = Object.keys(baseFields).length
        ? await patientRepository.updatePatient(patientId, organizationId, baseFields as UpdatePatientManagementDTO, client)
        : current;
      if (!next) throw new PatientNotFoundError(patientId);
      const replaced: Record<string, unknown> = {};
      if (contacts !== undefined) {
        await client.query(`UPDATE hms.patient_contacts SET active = false, is_primary = false WHERE patient_id = $1 AND active AND contact_type IN ('phone', 'email')`, [patientId]);
        const saved = [];
        for (const contact of contacts) {
          const row = await patientRepository.addContact({ ...contact, patient_id: patientId, is_primary: true, active: true }, organizationId, client);
          if (!row) throw new ConflictError('The patient contact could not be saved for this organization.');
          saved.push(row);
        }
        replaced.contacts = saved;
      }
      if (address !== undefined) {
        await client.query(`UPDATE hms.patient_addresses SET is_primary = false, valid_until = COALESCE(valid_until, current_date) WHERE patient_id = $1 AND is_primary`, [patientId]);
        const hasAddress = address && Object.values(address).some((value) => value !== undefined && value !== null && value !== '');
        const row = hasAddress ? await patientRepository.addAddress({ ...address, patient_id: patientId, address_type: null, is_primary: true, valid_from: null, valid_until: null }, organizationId, client) : null;
        if (hasAddress && !row) throw new ConflictError('The patient address could not be saved for this organization.');
        replaced.address = row;
      }
      if (emergencyContacts !== undefined) {
        await client.query(`UPDATE hms.patient_related_people SET active = false WHERE patient_id = $1 AND active AND is_emergency_contact`, [patientId]);
        const saved = [];
        for (const person of emergencyContacts) {
          const row = await patientRepository.addRelatedPerson({ ...person, patient_id: patientId, address: null, is_emergency_contact: true, is_guardian: false, is_next_of_kin: false, active: true }, organizationId, client);
          if (!row) throw new ConflictError('The emergency contact could not be saved for this organization.');
          saved.push(row);
        }
        replaced.emergencyContacts = saved;
      }
      const appUserId = await patientRepository.findAppUserIdByAuthUserId(authUserId, client);
      if (!appUserId) throw new UnauthorizedError('Your application account could not be resolved. Please sign in again.');
      const oldValues: Record<string, unknown> = {};
      for (const key of Object.keys(baseFields) as (keyof UpdatePatientManagementDTO)[]) {
        oldValues[key] = current[key];
      }
      await patientRepository.writePatientAuditLog(client, {
        organizationId,
        appUserId,
        patientId,
        action: 'PATIENT_UPDATED',
        oldValues,
        newValues: { ...baseFields, ...replaced },
      });
      return next;
    });
    return mapToPatientDTO(updated);
  }
}

export const patientService = new PatientService();
