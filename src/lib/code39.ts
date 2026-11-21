// Code 39 barcode encoder for tube labels. Code 39 covers A-Z and 0-9, needs no check digit and is
// read by every common handheld scanner. Returns bars as [x, width] in narrow-module units so a
// component can draw them as an SVG. No dependencies; safe in client components.
const PATTERNS: Record<string, string> = {
  // 9 elements (bar, space, bar, ...): n = narrow, w = wide.
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn',
  G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww',
  M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn',
  S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn',
};
const WIDE = 3;

export function code39Bars(text: string): { bars: Array<[number, number]>; width: number } {
  const value = `*${text.toUpperCase()}*`;
  const bars: Array<[number, number]> = [];
  let x = 0;
  for (const [index, char] of [...value].entries()) {
    const pattern = PATTERNS[char];
    if (!pattern) throw new Error(`Code 39 cannot encode '${char}'.`);
    [...pattern].forEach((element, i) => {
      const width = element === 'w' ? WIDE : 1;
      if (i % 2 === 0) bars.push([x, width]);
      x += width;
    });
    if (index < value.length - 1) x += 1; // inter-character gap
  }
  return { bars, width: x };
}
