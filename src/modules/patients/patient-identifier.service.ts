import { patientRepository } from './patient.repository';
import { CreatePatientIdentifierSchema } from './patient.validation';
import { PatientIdentifier, CreatePatientIdentifierDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientIdentifierDTO } from './patient.mapper';

export class PatientIdentifierService {
  async addIdentifier(patientId: string, organizationId: string, payload: unknown): Promise<PatientIdentifier> {
    const parseResult = CreatePatientIdentifierSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid identifier data', parseResult.error.format());
    }
    const dataToInsert: CreatePatientIdentifierDTO = { ...parseResult.data, patient_id: patientId };
    const identifier = await patientRepository.addIdentifier(dataToInsert, organizationId);
    if (!identifier) throw new ConflictError(`Cannot add identifier: Access denied or Patient does not exist.`);
    return mapToPatientIdentifierDTO(identifier);
  }

  async getIdentifiers(patientId: string, organizationId: string): Promise<PatientIdentifier[]> {
    const identifiers = await patientRepository.getIdentifiers(patientId, organizationId);
    return identifiers.map(mapToPatientIdentifierDTO);
  }
}
export const patientIdentifierService = new PatientIdentifierService();