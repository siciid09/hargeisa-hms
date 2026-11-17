import { IncidentsWorkspace } from '@/components/modules/incidents-workspace';

export const metadata = {
  title: 'Incidents | Hospital Management',
  description: 'Report safety incidents and manage their review, sign-off and closure.',
};

export default function IncidentsPage() {
  return <IncidentsWorkspace />;
}
