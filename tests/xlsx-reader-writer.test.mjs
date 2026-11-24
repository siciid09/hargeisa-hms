// The dependency-free Excel writer/reader used by the data-import template (2026-11-24).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { writeXlsx, STYLE } = await import('../src/lib/xlsx-writer.ts');
const { readXlsx, excelDate } = await import('../src/lib/xlsx-reader.ts');

test('a written workbook reads back: sheet names, hidden sheet, text, numbers and special characters', () => {
  const file = writeXlsx([
    { name: 'Read me', rows: [[{ v: 'Title & <notes>', s: STYLE.title }]] },
    { name: 'Staff', rows: [['Employee number*', "Father's name", 'Sex'], ['hint', '', ''], ['E-1', 'Cabdi "Ali"', 'Female'], ['E-2', 'Xasan', 'Male', 42]], freezeRows: 2, lists: [{ column: 2, fromRow: 3, toRow: 100, source: '"Male,Female"' }] },
    { name: 'Lists', rows: [['Sex'], ['Male'], ['Female']], hidden: true },
  ]);
  assert.equal(file.readUInt32LE(0), 0x04034b50, 'zip file');
  const sheets = readXlsx(file);
  assert.deepEqual(sheets.map((s) => s.name), ['Read me', 'Staff', 'Lists']);
  assert.equal(sheets[0].rows[0][0], 'Title & <notes>');
  assert.deepEqual(sheets[1].rows[2], ['E-1', 'Cabdi "Ali"', 'Female']);
  assert.deepEqual(sheets[1].rows[3], ['E-2', 'Xasan', 'Male', '42']);
});

test('dates: Excel serial numbers, dd/mm/yyyy and yyyy-mm-dd', () => {
  assert.equal(excelDate('45658'), '2025-01-01');
  assert.equal(excelDate('14/3/1990'), '1990-03-14');
  assert.equal(excelDate('2026-11-24'), '2026-11-24');
  assert.equal(excelDate(''), null);
  assert.equal(excelDate('next week'), null);
});

test('a file that is not .xlsx is refused with a plain message', () => {
  assert.throws(() => readXlsx(Buffer.from('not a spreadsheet')), /not an Excel \(\.xlsx\) file/);
});
