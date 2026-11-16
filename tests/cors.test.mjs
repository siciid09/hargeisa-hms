// Unit test for the auth/profile CORS allow-list (src/lib/cors.ts) and a source
// contract that neither controller falls back to a wildcard origin.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/cors.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { buildCorsHeaders, parseAllowedOrigins, resolveAllowedOrigin } = await import('../src/lib/cors.ts');

const ALLOWED = 'https://hms.example.org, https://patients.example.org:8443/ ,*,not a url';

test('parses only valid exact origins and ignores wildcards', () => {
  assert.deepEqual([...parseAllowedOrigins(ALLOWED)], ['https://hms.example.org', 'https://patients.example.org:8443']);
  assert.equal(parseAllowedOrigins(undefined).size, 0);
  assert.equal(parseAllowedOrigins('*').size, 0);
});

test('echoes a listed origin and rejects everything else', () => {
  assert.equal(resolveAllowedOrigin('https://hms.example.org', ALLOWED), 'https://hms.example.org');
  assert.equal(resolveAllowedOrigin('https://patients.example.org:8443', ALLOWED), 'https://patients.example.org:8443');
  assert.equal(resolveAllowedOrigin('https://evil.example.com', ALLOWED), null);
  assert.equal(resolveAllowedOrigin('http://hms.example.org', ALLOWED), null);
  assert.equal(resolveAllowedOrigin('https://hms.example.org.evil.com', ALLOWED), null);
  assert.equal(resolveAllowedOrigin('null', ALLOWED), null);
  assert.equal(resolveAllowedOrigin(null, ALLOWED), null);
});

test('never grants an origin when nothing is configured', () => {
  const headers = buildCorsHeaders('https://hms.example.org', undefined);
  assert.equal(headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(headers.Vary, 'Origin');
});

test('allowed origin gets the header plus Vary: Origin', () => {
  const headers = buildCorsHeaders('https://hms.example.org', ALLOWED);
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://hms.example.org');
  assert.equal(headers.Vary, 'Origin');
  assert.match(headers['Access-Control-Allow-Headers'], /Authorization/);
});

test('auth and profile controllers use the allow-list and have no wildcard fallback', async () => {
  for (const file of ['src/modules/auth/auth.controller.ts', 'src/modules/profile/profile.controller.ts']) {
    const source = await readFile(file, 'utf8');
    assert.match(source, /buildCorsHeaders\(/, file);
    assert.doesNotMatch(source, /Access-Control-Allow-Origin/, file);
    assert.doesNotMatch(source, /\?\?\s*'\*'/, file);
  }
});
