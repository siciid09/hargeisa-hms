// Code 128 (set B) barcode as an SVG string, for blood bag labels (hand test note 91). Set B covers the
// characters used in unit numbers (letters, digits, dash). No library: the pattern table is the standard
// one; each pattern is 6 widths (bar, space, …) and the stop pattern has 7.
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

/** Bar widths for the text (set B: ASCII 32-127), with the start code, checksum and stop pattern. */
export function code128Widths(text: string): number[] {
  const codes = [...text].map((ch) => {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 127) throw new Error('Code 128 set B cannot print this character.');
    return c - 32;
  });
  const checksum = codes.reduce((sum, code, i) => sum + code * (i + 1), START_B) % 103;
  return [START_B, ...codes, checksum, STOP].flatMap((code) => [...PATTERNS[code]].map(Number));
}

/** An SVG barcode, `height` pixels tall, with quiet zones of 10 modules on each side. */
export function code128Svg(text: string, height = 56, module = 2): string {
  const widths = code128Widths(text);
  const total = widths.reduce((a, b) => a + b, 0) + 20;
  let x = 10;
  const bars: string[] = [];
  widths.forEach((w, i) => { if (i % 2 === 0) bars.push(`<rect x="${x * module}" y="0" width="${w * module}" height="${height}"/>`); x += w; });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total * module}" height="${height}" viewBox="0 0 ${total * module} ${height}" role="img" aria-label="Barcode ${text.replace(/[<>&"]/g, '')}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars.join('')}</g></svg>`;
}
