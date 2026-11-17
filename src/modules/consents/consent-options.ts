// Consent option lists shared by the API and the browser (no server imports here).
export const CONSENT_TYPES = ['treatment', 'surgery', 'anaesthesia', 'blood_transfusion', 'procedure', 'imaging_contrast', 'data_sharing', 'photography', 'research'] as const;
/** Who signed: the patient themself, or a guardian / representative. */
export const SIGNER_RELATIONSHIPS = ['self', 'parent', 'legal_guardian', 'spouse', 'child', 'sibling', 'other_relative', 'legal_representative'] as const;
