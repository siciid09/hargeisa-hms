import type { AuthContext } from '@/lib/auth';
import { PERMISSIONS } from '@/lib/permission-codes';
import { getUnscopedPermissionCodes } from '@/modules/rbac/authorization.service';
import {
  findOrganizationTimeZone,
  getDashboardMetrics,
  getRecentActivity,
  getRecentPatients,
  getTodaySchedule,
  getUpcomingAppointments,
  type DashboardAppointmentPermissions,
  type DashboardMetricKey,
  type DashboardMetricPermissions,
} from './dashboard.repository';

type Section<T> = {
  status: 'success' | 'error' | 'restricted';
  data: T | null;
};

function section<T>(
  result: PromiseSettledResult<T>,
  permitted: boolean,
): Section<T> {
  if (!permitted) return { status: 'restricted', data: null };
  return result.status === 'fulfilled'
    ? { status: 'success', data: result.value }
    : { status: 'error', data: null };
}

function activityHref(
  entityType: string | null,
  entityId: string | null,
  permissions: { patients: boolean; appointments: boolean; staff: boolean },
) {
  if (!entityType || !entityId) return null;
  const id = encodeURIComponent(entityId);
  switch (entityType.toLowerCase()) {
    case 'patients':
      return permissions.patients ? `/patients/${id}` : null;
    case 'appointments':
      return permissions.appointments ? `/appointments?appointmentId=${id}` : null;
    case 'staff':
      return permissions.staff ? `/staff/${id}` : null;
    default:
      return null;
  }
}

export async function getDashboardSummary(auth: AuthContext) {
  const granted = new Set(await getUnscopedPermissionCodes(auth));
  const can = (permission: string) => granted.has(permission);
  const hasProviderDirectoryAccess = [
    PERMISSIONS.STAFF.READ,
    PERMISSIONS.STAFF.DEPARTMENT_ASSIGNMENT_READ,
    PERMISSIONS.DEPARTMENTS.READ,
    PERMISSIONS.FACILITIES.READ,
  ].every(can);

  const metricPermissions: DashboardMetricPermissions = {
    todayAppointments: can(PERMISSIONS.APPOINTMENTS.READ),
    activePatients: can(PERMISSIONS.PATIENTS.READ),
    activeStaff: can(PERMISSIONS.STAFF.READ),
    providers: hasProviderDirectoryAccess,
    departments: can(PERMISSIONS.DEPARTMENTS.READ),
    facilities: can(PERMISSIONS.FACILITIES.READ),
  };
  const appointmentPermissions: DashboardAppointmentPermissions = {
    patients: can(PERMISSIONS.PATIENTS.READ),
    staff: can(PERMISSIONS.STAFF.READ),
    departments: can(PERMISSIONS.DEPARTMENTS.READ),
  };
  const canReadAppointments = metricPermissions.todayAppointments;
  const canReadPatients = metricPermissions.activePatients;
  const canReadActivity = can(PERMISSIONS.AUDIT.READ);

  const timeZone = await findOrganizationTimeZone(auth.organizationId);
  const [metricsResult, todayResult, upcomingResult, patientsResult, activityResult] = await Promise.all([
    getDashboardMetrics(auth.organizationId, metricPermissions).then(
      (value) => ({ status: 'fulfilled', value }) as const,
      (reason: unknown) => ({ status: 'rejected', reason }) as const,
    ),
    canReadAppointments
      ? getTodaySchedule(auth.organizationId, appointmentPermissions).then(
          (value) => ({ status: 'fulfilled', value }) as const,
          (reason: unknown) => ({ status: 'rejected', reason }) as const,
        )
      : Promise.resolve({ status: 'fulfilled', value: null } as const),
    canReadAppointments
      ? getUpcomingAppointments(auth.organizationId, appointmentPermissions).then(
          (value) => ({ status: 'fulfilled', value }) as const,
          (reason: unknown) => ({ status: 'rejected', reason }) as const,
        )
      : Promise.resolve({ status: 'fulfilled', value: null } as const),
    canReadPatients
      ? getRecentPatients(auth.organizationId).then(
          (value) => ({ status: 'fulfilled', value }) as const,
          (reason: unknown) => ({ status: 'rejected', reason }) as const,
        )
      : Promise.resolve({ status: 'fulfilled', value: null } as const),
    canReadActivity
      ? getRecentActivity(auth.organizationId).then(
          (value) => ({ status: 'fulfilled', value }) as const,
          (reason: unknown) => ({ status: 'rejected', reason }) as const,
        )
      : Promise.resolve({ status: 'fulfilled', value: null } as const),
  ]);

  const metrics: Record<DashboardMetricKey, number | null> = metricsResult.status === 'fulfilled'
    ? metricsResult.value
    : {
        todayAppointments: null,
        activePatients: null,
        activeStaff: null,
        providers: null,
        departments: null,
        facilities: null,
      };
  const todaySchedule = section(todayResult, canReadAppointments);
  const upcomingAppointments = section(upcomingResult, canReadAppointments);
  const recentPatients = section(patientsResult, canReadPatients);
  const recentActivity = section(activityResult, canReadActivity);
  const linkedRecentActivity = {
    status: recentActivity.status,
    data: recentActivity.data?.map(({ entityType, entityId, ...item }) => ({
      ...item,
      entityType,
      href: activityHref(entityType, entityId, {
        patients: canReadPatients,
        appointments: canReadAppointments,
        staff: can(PERMISSIONS.STAFF.READ),
      }),
    })) ?? null,
  };

  return {
    organization: {
      id: auth.organizationId,
      name: auth.organizationName,
      timeZone,
    },
    metrics,
    metricsStatus: metricsResult.status === 'fulfilled' ? 'success' : 'error',
    activity: {
      todaySchedule,
      upcomingAppointments,
      recentPatients,
      recentActivity: linkedRecentActivity,
    },
    asOf: new Date().toISOString(),
  };
}
