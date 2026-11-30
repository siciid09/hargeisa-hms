// Stops junk in the laboratory test list (hand test 2026-11-30, note 25: "64 · wefsddc", "xgf · sdfvs").
// Plain checks only: they cannot tell a wrong name from a right one, but they stop random typing.

/** What is wrong with the code or name, in plain words; null when both are acceptable. */
export function catalogProblem(code: string | undefined, name: string | undefined): string | null {
  if (code !== undefined) {
    const c = code.trim();
    if (c.length < 2 || !/[A-Za-z]/.test(c)) return 'The code needs at least 2 characters and at least one letter, for example CBC or GLU-1.';
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(c)) return 'The code may use letters, numbers, spaces and . _ / - only.';
  }
  if (name !== undefined) {
    const n = name.trim();
    if (n.length < 3 || !/\p{L}{2}/u.test(n)) return 'Write the full test name (at least 3 letters), for example Full blood count.';
    // A word of four or more letters without any vowel is random typing, except short forms in capitals.
    if (n.split(/[^\p{L}]+/u).some((w) => w.length >= 4 && (w.match(/[A-Z]/g) ?? []).length < 2 && /^[a-z]+$/i.test(w) && !/[aeiouy]/i.test(w))) return 'That does not look like a test name. Write the full name, for example Full blood count.';
  }
  return null;
}
