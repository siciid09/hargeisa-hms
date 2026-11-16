import { StaffSchedulingWorkspace } from '@/components/modules/staff-scheduling/staff-scheduling-workspace';

export const metadata = { title: 'Leave Requests | Hospital Management', description: 'Versioned and reviewed staff leave requests.' };
export default function LeaveRequestsPage() { return <StaffSchedulingWorkspace mode="leave" />; }
