import { z } from 'zod';
import * as schemas from './patient.validation';

// Core Models
export type Patient = z.infer<typeof schemas.PatientManagementRecordSchema>;
export type PatientIdentifier = z.infer<typeof schemas.PatientIdentifierSchema>;
export type PatientContact = z.infer<typeof schemas.PatientContactSchema>;
export type PatientAddress = z.infer<typeof schemas.PatientAddressSchema>;
export type PatientRelatedPerson = z.infer<typeof schemas.PatientRelatedPersonSchema>;
export type PatientPreference = z.infer<typeof schemas.PatientPreferenceSchema>;
export type PatientFlag = z.infer<typeof schemas.PatientFlagSchema>;

// Data Transfer Objects (DTOs) for API Requests
export type CreatePatientDTO = z.infer<typeof schemas.CreatePatientSchema>;
export type UpdatePatientDTO = z.infer<typeof schemas.UpdatePatientSchema>;
export type CreatePatientManagementDTO = z.infer<typeof schemas.CreatePatientManagementSchema>;
export type UpdatePatientWithContactsDTO = z.infer<typeof schemas.UpdatePatientManagementSchema>;
/** Base patient columns only; contacts, address and emergency contacts are saved separately. */
export type UpdatePatientManagementDTO = Omit<UpdatePatientWithContactsDTO, 'contacts' | 'address' | 'emergency_contacts'>;

export type CreatePatientIdentifierDTO = z.infer<typeof schemas.CreatePatientIdentifierSchema>;
export type CreatePatientContactDTO = z.infer<typeof schemas.CreatePatientContactSchema>;
export type CreatePatientAddressDTO = z.infer<typeof schemas.CreatePatientAddressSchema>;
export type CreatePatientRelatedPersonDTO = z.infer<typeof schemas.CreatePatientRelatedPersonSchema>;
export type UpdatePatientPreferenceDTO = z.infer<typeof schemas.UpdatePatientPreferenceSchema>;
export type CreatePatientFlagDTO = z.infer<typeof schemas.CreatePatientFlagSchema>;
