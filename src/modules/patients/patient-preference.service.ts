import { patientRepository } from './patient.repository';
import { UpdatePatientPreferenceSchema } from './patient.validation';
import { PatientPreference, UpdatePatientPreferenceDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientPreferenceDTO } from './patient.mapper';

export class PatientPreferenceService {
  async updatePreferences(patientId: string, organizationId: string, payload: unknown): Promise<PatientPreference> {
    const parseResult = UpdatePatientPreferenceSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid preference data', parseResult.error.format());
    }
    const dataToUpsert: UpdatePatientPreferenceDTO = { ...parseResult.data, patient_id: patientId };
    const pref = await patientRepository.upsertPreferences(dataToUpsert, organizationId);
    if (!pref) throw new ConflictError(`Cannot save preferences: Access denied or Patient does not exist.`);
    return mapToPatientPreferenceDTO(pref);
  }

  async getPreferences(patientId: string, organizationId: string): Promise<PatientPreference | null> {
    const pref = await patientRepository.getPreferences(patientId, organizationId);
    return pref ? mapToPatientPreferenceDTO(pref) : null;
  }
}
export const patientPreferenceService = new PatientPreferenceService();