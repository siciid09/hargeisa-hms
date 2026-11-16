"use client";

import { Icon } from '@/components/ui/icon';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ManagementList } from './management-list';
import { PatientManagement } from './patient-management';
import { ProviderDirectory } from './provider-directory';
import { AppointmentsWorkspace } from './appointments-workspace';
import { OrganizationManagement } from './organization-management';
import { UsersAccessManagement } from './users-access-management';
import { StaffManagement } from './staff-management';
import { FacilitiesManagement } from './facilities-management';
import { DepartmentManagement } from './department-management';
import { SettingsWorkspace } from './settings-workspace';
import type { SettingsSection } from './settings-workspace';
import { RolesPermissionsManagement } from './roles-permissions-management';

type ModuleName = 'Patients' | 'Staff' | 'Departments' | 'Appointments' | 'Facilities' | 'Doctors & Providers' | 'Users & Access' | 'Organization' | 'Settings' | 'Roles & Permissions';

export function ModulePage({ module, initialSettingsSection = 'general' }: { module: ModuleName; initialSettingsSection?: SettingsSection }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  if (!token) return null;
  if (module === 'Staff') return <StaffManagement token={token} />;
  if (module === 'Facilities') return <FacilitiesManagement token={token} />;
  if (module === 'Departments') return <DepartmentManagement token={token} />;
  if (module === 'Settings') return <SettingsWorkspace token={token} initialSection={initialSettingsSection} />;
  if (module === 'Roles & Permissions') return <RolesPermissionsManagement token={token} />;
  const supported: ModuleName[] = ['Patients', 'Staff', 'Departments', 'Appointments', 'Facilities', 'Doctors & Providers'];
  const content = module === 'Patients'
    ? <PatientManagement token={token} />
    : module === 'Doctors & Providers'
      ? <ProviderDirectory token={token} />
      : module === 'Appointments'
        ? <AppointmentsWorkspace token={token} />
        : module === 'Organization'
          ? <OrganizationManagement token={token} />
          : module === 'Users & Access'
            ? <UsersAccessManagement token={token} />
          : supported.includes(module)
            ? <ManagementList module={module as Extract<ModuleName, 'Patients' | 'Staff' | 'Departments' | 'Appointments' | 'Facilities'>} token={token} />
            : <section className="module-view"><div className="module-heading"><div><div className="eyebrow"><span className="live-dot" /> MANAGEMENT</div><h1>{module}</h1><p>This screen requires a dedicated organization-scoped API workflow.</p></div></div><div className="module-panel module-unavailable"><div className="empty-symbol"><Icon name="shield" size={21} /></div><strong>Secure module setup in progress</strong><span>This area will be enabled when its data source and permission checks are connected.</span></div></section>;
  return <div className="module-route-main">{content}</div>;
}
