// Shared check that a free-text answer is real words, not keyboard mash (notes 112, 120; same rule as the
// medical gas names): at least `min` characters, at least two letters, no "aaaa", and no long word made only
// of consonants ("bkbkj" is refused as a whole answer, "sgfsdfgh" anywhere).
export function realTextProblem(value: string | null | undefined, label: string, min = 3): string | null {
  const text = (value ?? '').trim().replace(/\s+/g, ' ');
  if (text.length < min) return `${label}: write at least ${min} characters.`;
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 2) return `${label}: write it in words.`;
  if (/(.)\1{3,}/u.test(text)) return `${label}: write it in words.`;
  const words = text.split(/[\s/,()-]+/).filter(Boolean);
  if (words.some((w) => w.length >= 6 && /^[b-df-hj-np-tv-z]+$/i.test(w))) return `${label}: write it in words.`;
  // Text written in Latin letters without any vowel is not words ("bkbkj", "m mn"); Somali and English words have vowels.
  const latin = text.match(/[a-z]/gi) ?? [];
  if (latin.length >= 3 && latin.length === letters.length && !/[aeiouy]/i.test(text)) return `${label}: write it in words.`;
  return null;
}

/** Care plan titles (design spec B8): real words, at least 3 letters, and not one short stub ("edg", "g", "df"). */
export function planTitleProblem(value: string | null | undefined): string | null {
  const text = (value ?? '').trim().replace(/\s+/g, ' ');
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 3) return 'Plan title: write at least 3 letters.';
  if (!text.includes(' ') && text.length <= 3) return 'Plan title: write it in words, for example "Pain control".';
  return realTextProblem(text, 'Plan title');
}
