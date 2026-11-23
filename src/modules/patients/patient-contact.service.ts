import { patientRepository } from './patient.repository';
import { CreatePatientContactSchema } from './patient.validation';
import { PatientContact, CreatePatientContactDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientContactDTO } from './patient.mapper';

const PHONE_PATTERN = /^\+?[0-9().\-\s]{7,25}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class PatientContactService {
  async addContact(patientId: string, organizationId: string, payload: unknown): Promise<PatientContact> {
    const parseResult = CreatePatientContactSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid contact data', parseResult.error.format());
    }
    // Same rules as registration: a phone has only digits and separators, an email looks like one.
    const { contact_type: type, contact_value: value } = parseResult.data;
    if (type === 'phone' && !PHONE_PATTERN.test(value.trim())) throw new ValidationError('Enter a valid phone number (digits only, at least 7).');
    if (type === 'email' && !EMAIL_PATTERN.test(value.trim())) throw new ValidationError('Enter a valid email address.');
    if (type !== 'phone' && type !== 'email') throw new ValidationError('Contact type must be phone or email.');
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