// Found 2026-11-30: the QR code was empty for everybody, and wrong authenticator codes were not
// counted because the database refused the counter's key.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { attemptBucket, qrImage } = await import('../src/modules/mfa/mfa.service.ts');

test('the attempt counter key is one the database accepts', () => {
  const sql = readFileSync(new URL('../database/migrations/20261026_auth_rate_limits.sql', import.meta.url), 'utf8');
  const rule = new RegExp(sql.match(/bucket ~ '([^']+)'/)[1]);
  assert.match(attemptBucket('11111111-1111-4111-8111-111111111111'), rule);
  assert.notEqual(attemptBucket('a'), attemptBucket('b'));
});

test('the QR code becomes an image address a browser can draw', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" fill="#000"></svg>';
  for (const raw of [svg, `data:image/svg+xml;utf-8,${svg}`, `data:image/svg+xml;utf-8,${encodeURIComponent(svg)}`]) {
    assert.equal(Buffer.from(qrImage(raw).replace('data:image/svg+xml;base64,', ''), 'base64').toString(), svg);
  }
  assert.equal(qrImage('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});
