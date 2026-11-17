// API error codes must not depend on class names: production minification renamed them
// (responses carried code "" or "_"). Every AppError subclass declares its name explicitly.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/error-codes.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const errors = await import('../src/lib/errors.ts');
const { errorResponse } = await import('../src/lib/response.ts');

test('every exported error class declares an explicit name used as the API code', async () => {
  const source = await readFile('src/lib/errors.ts', 'utf8');
  const classes = [...source.matchAll(/export class (\w+)\s+extends\s+(\w+)/g)].filter((m) => m[2] !== 'Error').map((m) => m[1]);
  assert.ok(classes.length >= 10);
  for (const name of classes) assert.ok(source.includes(`override name = '${name}'`), `${name} needs an explicit name`);
});

test('the API code is the declared name even if the class were renamed', async () => {
  const cases = [[new errors.ValidationError('x'), 'ValidationError', 400], [new errors.ConflictError('x'), 'ConflictError', 409],
    [new errors.ForbiddenError(), 'ForbiddenError', 403], [new errors.NotFoundError(), 'NotFoundError', 404], [new errors.UnauthorizedError(), 'UnauthorizedError', 401],
    [new errors.PasswordChangeRequiredError(), 'PasswordChangeRequiredError', 403]];
  for (const [error, code, status] of cases) {
    const response = errorResponse(error);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  }
  // Simulate a minified subclass name: the field still wins.
  const Renamed = { _: class extends errors.ValidationError {} }._;
  assert.equal(new Renamed('x').name, 'ValidationError');
});
