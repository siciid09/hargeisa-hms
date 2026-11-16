import { patientRepository } from './patient.repository';
import { CreatePatientFlagSchema } from './patient.validation';
import { PatientFlag, CreatePatientFlagDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientFlagDTO } from './patient.mapper';

export class PatientFlagService {
  async addFlag(patientId: string, organizationId: string, payload: unknown): Promise<PatientFlag> {
    const parseResult = CreatePatientFlagSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid flag data', parseResult.error.format());
    }
    const dataToInsert: CreatePatientFlagDTO = { ...parseResult.data, patient_id: patientId };
    const flag = await patientRepository.addFlag(dataToInsert, organizationId);
    if (!flag) throw new ConflictError(`Cannot add flag: Access denied or Patient does not exist.`);
    return mapToPatientFlagDTO(flag);
  }

  async getFlags(patientId: string, organizationId: string): Promise<PatientFlag[]> {
    const flags = await patientRepository.getFlags(patientId, organizationId);
    return flags.map(mapToPatientFlagDTO);
  }
}
export const patientFlagService = new PatientFlagService();