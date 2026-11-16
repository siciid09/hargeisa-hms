import { patientRepository } from './patient.repository';
import { CreatePatientAddressSchema } from './patient.validation';
import { PatientAddress, CreatePatientAddressDTO } from './patient.types';
import { ValidationError, ConflictError } from '@/lib/errors';
import { mapToPatientAddressDTO } from './patient.mapper';

export class PatientAddressService {
  async addAddress(patientId: string, organizationId: string, payload: unknown): Promise<PatientAddress> {
    const parseResult = CreatePatientAddressSchema.omit({ patient_id: true }).safeParse(payload);
    if (!parseResult.success) {
      throw new ValidationError('Invalid address data', parseResult.error.format());
    }
    const dataToInsert: CreatePatientAddressDTO = { ...parseResult.data, patient_id: patientId };
    const address = await patientRepository.addAddress(dataToInsert, organizationId);
    if (!address) throw new ConflictError(`Cannot add address: Access denied or Patient does not exist.`);
    return mapToPatientAddressDTO(address);
  }

  async getAddresses(patientId: string, organizationId: string): Promise<PatientAddress[]> {
    const addresses = await patientRepository.getAddresses(patientId, organizationId);
    return addresses.map(mapToPatientAddressDTO);
  }
}
export const patientAddressService = new PatientAddressService();