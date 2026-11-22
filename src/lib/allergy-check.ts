// Dispensing allergy check (backlog 2026-11-22 A2). Compares the patient's recorded allergies with
// the medicine about to be dispensed. A match is a WARNING for the pharmacist to confirm, not a block:
// the substance name may be written many ways, so the pharmacist must still read the list.
export type AllergyRecord = { substanceName?: string | null; clinicalStatus?: string | null; verificationStatus?: string | null; criticality?: string | null; reactionSummary?: string | null };

// Common drug families, so "Penicillin" warns on amoxicillin and "Sulfa" warns on co-trimoxazole.
const FAMILIES: Record<string, string[]> = {
  penicillin: ['penicillin', 'amoxicillin', 'amoxycillin', 'ampicillin', 'cloxacillin', 'flucloxacillin', 'piperacillin', 'co-amoxiclav', 'augmentin', 'benzathine'],
  cephalosporin: ['cef', 'ceph'],
  sulfa: ['sulfa', 'sulpha', 'sulfamethoxazole', 'co-trimoxazole', 'cotrimoxazole', 'septrin', 'bactrim', 'sulfadiazine', 'sulfadoxine'],
  nsaid: ['nsaid', 'ibuprofen', 'diclofenac', 'naproxen', 'aspirin', 'ketorolac', 'indomethacin', 'mefenamic', 'piroxicam', 'meloxicam'],
  aspirin: ['aspirin', 'acetylsalicylic'],
  quinolone: ['floxacin', 'quinolone'],
  macrolide: ['mycin', 'macrolide'],
  opioid: ['morphine', 'codeine', 'tramadol', 'pethidine', 'fentanyl', 'opioid'],
};
const FAMILY_ALIASES: Record<string, string> = { penicillins: 'penicillin', cephalosporins: 'cephalosporin', sulphonamide: 'sulfa', sulfonamide: 'sulfa', sulphonamides: 'sulfa', sulfonamides: 'sulfa', sulpha: 'sulfa', nsaids: 'nsaid', quinolones: 'quinolone', fluoroquinolone: 'quinolone', macrolides: 'macrolide', opioids: 'opioid', opiates: 'opioid' };

const words = (value: string) => value.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 4);

export function isActiveAllergy(a: AllergyRecord) {
  const clinical = (a.clinicalStatus ?? 'active').toLowerCase();
  const verification = (a.verificationStatus ?? '').toLowerCase();
  return clinical !== 'inactive' && clinical !== 'resolved' && verification !== 'refuted' && verification !== 'entered-in-error';
}

/** Allergies that may match the medicine (by its generic and brand names). */
export function matchingAllergies(allergies: AllergyRecord[], medicineNames: (string | null | undefined)[]): AllergyRecord[] {
  const medicine = medicineNames.filter(Boolean).join(' ').toLowerCase();
  if (!medicine.trim()) return [];
  return allergies.filter(isActiveAllergy).filter((a) => {
    const substance = (a.substanceName ?? '').toLowerCase();
    for (const word of words(substance)) {
      if (medicine.includes(word)) return true;
      const family = FAMILIES[word] ? word : FAMILY_ALIASES[word];
      if (family && FAMILIES[family].some((member) => medicine.includes(member))) return true;
    }
    // The medicine name inside the allergy text, e.g. allergy "Amoxicillin rash", medicine "Amoxicillin 500 mg".
    return words(medicine).some((word) => /[a-z]{4,}/.test(word) && substance.includes(word));
  });
}
