import { StaffProfile } from '@/components/modules/staff-profile';

export default async function StaffProfilePage({ params }: { params: Promise<{ staffId: string }> }) {
  const { staffId } = await params;
  return <StaffProfile staffId={staffId} />;
}
