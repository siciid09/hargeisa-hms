// One password rule for staff accounts (owner decision, backlog 2026-11-22b item 1):
// at least 10 characters, with letters and digits. Used by the first-login screen, Settings →
// Security, admin temporary passwords and the server. Only checked when a password is SET:
// existing passwords keep working until they are changed.
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 72; // the sign-in provider ignores bytes after 72
export const PASSWORD_RULE_TEXT = 'At least 10 characters, with letters and digits.';

/** Problem with the password in plain words, or null when it follows the rule. */
export function passwordRuleProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Use both letters and digits.';
  return null;
}
