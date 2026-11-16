import { patientRepository } from './patient.repository';
import { CreatePatientRelatedPersonSchema } from './patient.validation';
import { PatientRelatedPerson, CreatePatientRelatedPersonDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientRelatedPersonDTO } from './patient.mapper';

export class PatientRelativeService {
  async addRelatedPerson(patientId: string, organizationId: string, payload: unknown): Promise<PatientRelatedPerson> {
    const parseResult = CreatePatientRelatedPersonSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid relative data', parseResult.error.format());
    }
    const dataToInsert: CreatePatientRelatedPersonDTO = { ...parseResult.data, patient_id: patientId };
    const relative = await patientRepository.addRelatedPerson(dataToInsert, organizationId);
    if (!relative) throw new ConflictError(`Cannot add relative: Access denied or Patient does not exist.`);
    return mapToPatientRelatedPersonDTO(relative);
  }

  async getRelatedPeople(patientId: string, organizationId: string): Promise<PatientRelatedPerson[]> {
    const relatives = await patientRepository.getRelatedPeople(patientId, organizationId);
    return relatives.map(mapToPatientRelatedPersonDTO);
  }
}
export const patientRelativeService = new PatientRelativeService();