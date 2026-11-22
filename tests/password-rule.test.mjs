// Backlog 2026-11-22b item 1: one password rule (10+ characters, letters and digits) everywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PASSWORD_RULE_TEXT, passwordRuleProblem } from '../src/lib/password-rule.ts';

test('the rule: at least 10 characters, letters and digits, at most 72', () => {
  assert.equal(passwordRuleProblem('Short1'), 'Use at least 10 characters.');
  assert.equal(passwordRuleProblem('onlyletters'), 'Use both letters and digits.');
  assert.equal(passwordRuleProblem('1234567890'), 'Use both letters and digits.');
  assert.equal(passwordRuleProblem(`a1${'x'.repeat(71)}`), 'Use at most 72 characters.');
  assert.equal(passwordRuleProblem('Hargeisa2026'), null);
  assert.equal(PASSWORD_RULE_TEXT, 'At least 10 characters, with letters and digits.');
});

test('every place that sets a staff password uses the shared rule', () => {
  for (const file of ['src/modules/profile/profile.validation.ts', 'src/modules/staff/staff-onboarding.ts', 'src/components/auth/change-password-screen.tsx',
    'src/components/modules/settings-workspace.tsx', 'src/components/modules/user-account-panel.tsx', 'src/components/modules/staff-login-onboarding.tsx']) {
    assert.match(fs.readFileSync(file, 'utf8'), /passwordRuleProblem/, file);
  }
  assert.doesNotMatch(fs.readFileSync('src/modules/profile/profile.validation.ts', 'utf8'), /newPassword: z\.string\(\)\.min\(8\)/);
});

test('server rejects a short new password when changing your own', async () => {
  const { changePasswordSchema } = await import('../src/modules/profile/profile.validation.ts');
  const short = changePasswordSchema.safeParse({ currentPassword: 'old-pass-1', newPassword: 'abc12345', confirmPassword: 'abc12345' });
  assert.equal(short.success, false);
  assert.ok(short.error.issues.some((i) => i.message === 'Use at least 10 characters.'));
  assert.equal(changePasswordSchema.safeParse({ currentPassword: 'old-pass-1', newPassword: 'Hargeisa2026', confirmPassword: 'Hargeisa2026' }).success, true);
});
