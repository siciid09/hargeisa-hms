import { ClinicalHandoversWorkspace } from '@/components/modules/clinical-handovers-workspace';

export const metadata = {
  title: 'Clinical Handovers | Hospital Management',
  description: 'Handover inbox: handovers addressed to you, sent by you, and awaiting acknowledgement.',
};

export default function ClinicalHandoversPage() {
  return <ClinicalHandoversWorkspace />;
}
