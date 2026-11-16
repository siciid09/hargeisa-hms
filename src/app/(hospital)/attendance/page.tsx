import { StaffSchedulingWorkspace } from '@/components/modules/staff-scheduling/staff-scheduling-workspace';

export const metadata = { title: 'Attendance | Hospital Management', description: 'Authenticated clock events and reviewed attendance corrections.' };
export default function AttendancePage() { return <StaffSchedulingWorkspace mode="attendance" />; }
