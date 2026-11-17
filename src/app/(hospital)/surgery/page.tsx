import { SurgeryWorkspace } from '@/components/modules/surgery-workspace';

export const metadata = {
  title: 'Surgery | Hospital Management',
  description: 'Surgical requests, theatre scheduling, WHO Surgical Safety Checklist and recovery.',
};

export default function SurgeryPage() {
  return <SurgeryWorkspace />;
}
