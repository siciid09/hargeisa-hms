// Database integration test: runs the real access queries against a run-owned
// disposable PostgreSQL database created by tests/helpers/hms-disposable-postgres.mjs
// (127.0.0.1:5433, dropped afterwards). It never connects to Supabase.
//
// Run (needs HMS_MIGRATION_TEST_PROVISIONING_URL for the local test cluster):
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/staff-employment-access.integration.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';
import { CASES, createSyntheticSchema, seedSyntheticStaff, verifyAccessPaths } from './helpers/staff-employment-access-scenario.mjs';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';

let activeClient = null;
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const query = async (text, values) => {
  if (!activeClient) throw new Error('No disposable database client is active.');
  return activeClient.query(text, values);
};

mock.module(sourceUrl('src/lib/database.ts'), { namedExports: { query, transaction: async (fn) => fn(activeClient) } });
mock.module('jose', {
  namedExports: {
    createRemoteJWKSet: () => ({}),
    jwtVerify: async (token) => ({ payload: { sub: token } }),
    errors: {
      JWTExpired: class extends Error {}, JWSSignatureVerificationFailed: class extends Error {}, JWTClaimValidationFailed: class extends Error {},
      JWTInvalid: class extends Error {}, JWSInvalid: class extends Error {}, JWKSNoMatchingKey: class extends Error {},
    },
  },
});

const { getAuthContext } = await import('../src/lib/auth.ts');
const repository = await import('../src/modules/rbac/authorization.repository.ts');

test('only staff with active employment get HMS access (disposable database)', {
  skip: process.env.HMS_MIGRATION_TEST_PROVISIONING_URL ? false : 'HMS_MIGRATION_TEST_PROVISIONING_URL is not set',
}, async () => {
  const outcome = await withDisposablePostgres({
    action: async ({ client }) => {
      activeClient = client;
      try {
        await createSyntheticSchema(client);
        await seedSyntheticStaff(client);
        return await verifyAccessPaths({ client, modules: { getAuthContext, repository }, assert });
      } finally {
        activeClient = null;
      }
    },
  });
  assert.equal(outcome.cleaned, true);
  assert.equal(outcome.result.length, CASES.length);
});
