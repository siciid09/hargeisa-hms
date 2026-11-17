import { ProceduresWorkspace } from '@/components/modules/procedures-workspace';

export const metadata = {
  title: 'Procedures | Hospital Management',
  description: 'Procedure work list: schedule, start, complete, cancel and correct procedures.',
};

export default function ProceduresPage() {
  return <ProceduresWorkspace />;
}
