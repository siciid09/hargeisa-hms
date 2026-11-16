import { StaffSchedulingWorkspace } from '@/components/modules/staff-scheduling/staff-scheduling-workspace';

export const metadata = { title: 'Staff Scheduling | Hospital Management', description: 'Facility-scoped staff schedules and explicit shift workflows.' };
export default function StaffSchedulingPage() { return <StaffSchedulingWorkspace mode="schedule" />; }
