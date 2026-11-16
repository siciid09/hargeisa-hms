import { EquipmentWorkspace } from '@/components/modules/equipment-maintenance/equipment-workspace';

export const metadata = { title: 'Asset Maintenance | Hospital Management', description: 'Maintenance work orders, verification and equipment service history.' };

export default function AssetMaintenancePage() { return <EquipmentWorkspace mode="maintenance" />; }
