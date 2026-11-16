// Shared scenario for the staff employment access tests.
// Builds a minimal synthetic `hms` schema in an EMPTY disposable database,
// seeds synthetic staff in each employment state, and checks that every
// access query only admits staff whose employment is active.
// All identifiers and names are synthetic. Never point this at a real database.

export const ORGANIZATION_ID = 'a1000000-0000-4000-8000-0000000000a1';
export const FACILITY_ID = 'a2000000-0000-4000-8000-0000000000a1';
export const ROLE_ID = 'a3000000-0000-4000-8000-0000000000a1';
export const PERMISSION_ID = 'a4000000-0000-4000-8000-0000000000a1';
export const PERMISSION_CODE = 'patients.read';

// auth user id (JWT subject) for each synthetic staff member and the expected outcome.
export const CASES = [
  { key: 'active', sub: 'b0000000-0000-4000-8000-000000000001', userStatus: 'active', employment: 'active', termination: null, allowed: true },
  { key: 'terminated-status', sub: 'b0000000-0000-4000-8000-000000000002', userStatus: 'active', employment: 'terminated', termination: null, allowed: false },
  { key: 'terminated-yesterday', sub: 'b0000000-0000-4000-8000-000000000003', userStatus: 'active', employment: 'active', termination: -1, allowed: false },
  { key: 'terminates-today', sub: 'b0000000-0000-4000-8000-000000000004', userStatus: 'active', employment: 'active', termination: 0, allowed: false },
  { key: 'terminates-tomorrow', sub: 'b0000000-0000-4000-8000-000000000005', userStatus: 'active', employment: 'active', termination: 1, allowed: true },
  { key: 'active-mixed-case', sub: 'b0000000-0000-4000-8000-000000000006', userStatus: 'active', employment: ' Active ', termination: null, allowed: true },
  { key: 'suspended', sub: 'b0000000-0000-4000-8000-000000000007', userStatus: 'active', employment: 'suspended', termination: null, allowed: false },
  { key: 'app-user-inactive', sub: 'b0000000-0000-4000-8000-000000000008', userStatus: 'inactive', employment: 'active', termination: null, allowed: false },
];

export async function createSyntheticSchema(client) {
  const existing = await client.query(`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'hms') AS exists`);
  if (existing.rows[0].exists) {
    throw new Error('Refusing to run: schema "hms" already exists. This scenario only runs on an empty disposable database.');
  }
  await client.query(`
    CREATE SCHEMA hms;
    CREATE TABLE hms.organizations (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE hms.facilities (id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES hms.organizations(id));
    CREATE TABLE hms.departments (id uuid PRIMARY KEY, facility_id uuid NOT NULL REFERENCES hms.facilities(id));
    CREATE TABLE hms.app_users (id uuid PRIMARY KEY, auth_user_id uuid UNIQUE NOT NULL, status text NOT NULL);
    CREATE TABLE hms.staff (
      id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES hms.organizations(id),
      user_id uuid REFERENCES hms.app_users(id), employment_status text NOT NULL DEFAULT 'active',
      termination_date date, updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE hms.roles (
      id uuid PRIMARY KEY, organization_id uuid REFERENCES hms.organizations(id), code text NOT NULL,
      name text NOT NULL, active boolean NOT NULL DEFAULT true, is_system_role boolean NOT NULL DEFAULT false
    );
    CREATE TABLE hms.user_roles (
      id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES hms.app_users(id), role_id uuid NOT NULL REFERENCES hms.roles(id),
      facility_id uuid, department_id uuid, starts_at timestamptz, ends_at timestamptz, active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE hms.permissions (id uuid PRIMARY KEY, code text UNIQUE NOT NULL);
    CREATE TABLE hms.role_permissions (role_id uuid NOT NULL REFERENCES hms.roles(id), permission_id uuid NOT NULL REFERENCES hms.permissions(id));
  `);
}

export async function seedSyntheticStaff(client) {
  await client.query(`INSERT INTO hms.organizations (id, name) VALUES ($1, 'Synthetic Hospital')`, [ORGANIZATION_ID]);
  await client.query(`INSERT INTO hms.facilities (id, organization_id) VALUES ($1, $2)`, [FACILITY_ID, ORGANIZATION_ID]);
  await client.query(`INSERT INTO hms.roles (id, organization_id, code, name) VALUES ($1, $2, 'doctor', 'Doctor')`, [ROLE_ID, ORGANIZATION_ID]);
  await client.query(`INSERT INTO hms.permissions (id, code) VALUES ($1, $2)`, [PERMISSION_ID, PERMISSION_CODE]);
  await client.query(`INSERT INTO hms.role_permissions (role_id, permission_id) VALUES ($1, $2)`, [ROLE_ID, PERMISSION_ID]);
  for (const [index, item] of CASES.entries()) {
    const suffix = String(index + 1).padStart(12, '0');
    const appUserId = `c0000000-0000-4000-8000-${suffix}`;
    const staffId = `d0000000-0000-4000-8000-${suffix}`;
    const userRoleId = `e0000000-0000-4000-8000-${suffix}`;
    await client.query(`INSERT INTO hms.app_users (id, auth_user_id, status) VALUES ($1, $2, $3)`, [appUserId, item.sub, item.userStatus]);
    await client.query(
      `INSERT INTO hms.staff (id, organization_id, user_id, employment_status, termination_date)
       VALUES ($1, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE (now() AT TIME ZONE 'Africa/Mogadishu')::date + $5::int END)`,
      [staffId, ORGANIZATION_ID, appUserId, item.employment, item.termination],
    );
    await client.query(`INSERT INTO hms.user_roles (id, user_id, role_id) VALUES ($1, $2, $3)`, [userRoleId, appUserId, ROLE_ID]);
  }
}

/**
 * Runs every access path for every case.
 * `modules` = { getAuthContext, repository } loaded with `src/lib/database.ts` mocked onto `client`.
 */
export async function verifyAccessPaths({ client, modules, assert }) {
  const { getAuthContext, repository } = modules;
  const results = [];
  for (const item of CASES) {
    const request = { headers: { get: (name) => (name.toLowerCase() === 'authorization' ? `Bearer ${item.sub}` : null) } };
    let authAllowed;
    try {
      const context = await getAuthContext(request);
      assert.equal(context.organizationId, ORGANIZATION_ID);
      authAllowed = true;
    } catch (error) {
      assert.equal(error?.name, 'UnauthorizedError', `${item.key}: expected UnauthorizedError, got ${error}`);
      assert.equal(error?.statusCode, 401, `${item.key}: expected HTTP 401`);
      authAllowed = false;
    }
    const belongs = await repository.userBelongsToOrganization(item.sub, ORGANIZATION_ID);
    const codes = await repository.findUnscopedUserPermissionCodes(item.sub, ORGANIZATION_ID);
    const assignments = await repository.checkUserPermission(item.sub, ORGANIZATION_ID, PERMISSION_CODE, null, null);
    const inTransaction = await repository.hasPermissionForActor(client, item.sub, ORGANIZATION_ID, PERMISSION_CODE, FACILITY_ID, null);

    assert.equal(authAllowed, item.allowed, `${item.key}: getAuthContext`);
    assert.equal(belongs, item.allowed, `${item.key}: userBelongsToOrganization`);
    assert.equal(codes.includes(PERMISSION_CODE), item.allowed, `${item.key}: findUnscopedUserPermissionCodes`);
    assert.equal(assignments.length > 0, item.allowed, `${item.key}: checkUserPermission`);
    assert.equal(inTransaction, item.allowed, `${item.key}: hasPermissionForActor`);
    results.push({ key: item.key, allowed: item.allowed });
  }
  return results;
}
