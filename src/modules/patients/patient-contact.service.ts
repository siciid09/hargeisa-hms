import { patientRepository } from './patient.repository';
import { CreatePatientContactSchema } from './patient.validation';
import { PatientContact, CreatePatientContactDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientContactDTO } from './patient.mapper';

export class PatientContactService {
  async addContact(patientId: string, organizationId: string, payload: unknown): Promise<PatientContact> {
    const parseResult = CreatePatientContactSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid contact data', parseResult.error.format());
    }
    const dataToInsert: CreatePatientContactDTO = { ...parseResult.data, patient_id: patientId };
    const contact = await patientRepository.addContact(dataToInsert, organizationId);
    if (!contact) throw new ConflictError(`Cannot add contact: Access denied or Patient does not exist.`);
    return mapToPatientContactDTO(contact);
  }

  async getContacts(patientId: string, organizationId: string): Promise<PatientContact[]> {
    const contacts = await patientRepository.getContacts(patientId, organizationId);
    return contacts.map(mapToPatientContactDTO);
  }
}
export const patientContactService = new PatientContactService();