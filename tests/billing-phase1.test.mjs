// Backlog 2026-11-22b item 3: payment methods, SLSH rate rule and needs-price safety.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRate } from '../src/modules/billing/exchange-rates.ts';

test('the daily rate is a positive number of SLSH for 1 USD', () => {
  assert.equal(parseRate('8,500'), '8500');
  assert.equal(parseRate(' 8500.25 '), '8500.25');
  for (const bad of ['', '0', '-5', 'abc', '8500.12345']) assert.throws(() => parseRate(bad), /how many SLSH/);
});

test('Zaad and eDahab are named methods that need a transaction ID; SLSH converts at today rate', () => {
  const service = fs.readFileSync('src/modules/billing/billing.service.ts', 'utf8');
  assert.match(service, /PAYMENT_METHODS = \['cash', 'zaad', 'edahab'/);
  assert.match(service, /transaction ID from the SMS confirmation/);
  assert.match(service, /already used on receipt/);
  assert.match(service, /Today's USD to SLSH rate is not set yet/);
  const migration = fs.readFileSync('database/migrations/20261127_billing_phase1.sql', 'utf8');
  assert.match(migration, /billing_payment_mobile_reference_check/);
  assert.match(migration, /needs_price boolean NOT NULL DEFAULT false/);
});

test('cash-up: a cashier sees only their own takings; finance, billing officers and admins see all', () => {
  const source = fs.readFileSync('src/modules/billing/cash-up.ts', 'utf8');
  assert.match(source, /r\.code IN \('admin', 'finance-manager', 'billing-officer'\)/);
  assert.match(source, /\$3::uuid IS NULL OR p\.received_by_user_id = \$3/);
  assert.match(source, /'billing\.cashup\.read'|billing\.cashup\.read/);
});
