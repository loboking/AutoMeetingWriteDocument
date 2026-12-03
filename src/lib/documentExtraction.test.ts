import { describe, it, expect } from 'vitest';
import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';
import * as XLSX from 'xlsx';
import { extractDocument } from './documentExtraction';
import { MAX_TEXT_CHARS, documentFormat, validateTranscript } from './inputPolicy';

describe('document input and extraction', () => {
  it('rejects unsupported document extensions even with a text MIME', () => {
    for (const ext of ['ppt', 'pptx', 'doc', 'xls', 'hwp', 'html', 'csv', 'zip']) {
      expect(documentFormat({ name: `file.${ext}`, type: 'text/plain' })).toBeNull();
    }
    expect(documentFormat({ name: '회의.MD', type: 'text/plain' })).toBe('md');
    expect(documentFormat({ name: '회의.pdf', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toBeNull();
  });

  it('accepts the exact text boundary and rejects overflow without truncating', async () => {
    const exact = '가'.repeat(MAX_TEXT_CHARS);
    expect(validateTranscript(exact)).toBeNull();
    expect((await extractDocument(Buffer.from(exact), 'txt')).text).toBe(exact);
    expect(validateTranscript(exact + '나')).toContain('100,000');
    await expect(extractDocument(Buffer.from(exact + '나'), 'txt')).rejects.toThrow('100,000');
    expect(validateTranscript({ text: exact })).toBe('텍스트가 필요합니다.');
  });

  it('reads Korean UTF-8 and BOM UTF-16; rejects invalid encoding and binaries', async () => {
    const text = '첫 번째 안건\n마지막 결정 사항';
    expect((await extractDocument(Buffer.from(text), 'txt')).text).toBe(text);
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    expect((await extractDocument(utf16, 'txt')).text).toBe(text);
    await expect(extractDocument(Buffer.from([0xb0, 0xa1]), 'txt')).rejects.toThrow('인코딩');
    await expect(extractDocument(Buffer.from('PK\u0000\u0001'), 'txt')).rejects.toThrow('인코딩');
    expect((await extractDocument(Buffer.from('# 본문\n![그림](image.png)'), 'md')).report.warnings).toHaveLength(1);
  });

  it('preserves page boundaries and reports textless pages in a mixed PDF', async () => {
    const pdf = new jsPDF();
    pdf.text('FIRST PAGE SENTINEL', 10, 10);
    pdf.addPage(); pdf.rect(10, 10, 30, 30, 'F');
    pdf.addPage(); pdf.text('LAST PAGE SENTINEL', 10, 10);
    const result = await extractDocument(Buffer.from(pdf.output('arraybuffer')), 'pdf');
    expect(result.report.units).toHaveLength(3);
    expect(result.report.units[1].characters).toBe(0);
    expect(result.report.warnings.join(' ')).toContain('2페이지');
    expect(result.text).toContain('FIRST PAGE SENTINEL');
    expect(result.text).toContain('LAST PAGE SENTINEL');
    expect(result.text).toContain('## 3페이지');
    const blank = new jsPDF(); blank.rect(10, 10, 20, 20, 'F');
    await expect(extractDocument(Buffer.from(blank.output('arraybuffer')), 'pdf')).rejects.toThrow('OCR');
  });

  it('reads DOCX paragraphs and table text and discloses structural limits', async () => {
    const doc = new Document({ sections: [{ children: [
      new Paragraph('처음 안건'),
      new Table({ rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph('표 안의 결정')] })] })] }),
      new Paragraph('마지막 발언'),
    ] }] });
    const result = await extractDocument(await Packer.toBuffer(doc), 'docx');
    for (const text of ['처음 안건', '표 안의 결정', '마지막 발언']) expect(result.text).toContain(text);
    expect(result.report.warnings.join(' ')).toContain('페이지별 완전성');
    await expect(extractDocument(Buffer.from('not a docx'), 'docx')).rejects.toThrow();
  });

  it('reads all XLSX sheets, including hidden sheets, and warns on uncached formulas', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['첫 시트', 123], ['결정', '진행']]), '회의');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), '빈 시트');
    const sheet = XLSX.utils.aoa_to_sheet([['마지막 시트', 12]]);
    sheet.C1 = { t: 'n', f: 'B1*2' }; sheet['!ref'] = 'A1:C1';
    XLSX.utils.book_append_sheet(workbook, sheet, '숨김 안건');
    workbook.Workbook = { Sheets: [{ name: '회의' }, { name: '빈 시트' }, { name: '숨김 안건', Hidden: 1 }] };
    const result = await extractDocument(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), 'xlsx');
    expect(result.report.units.map(unit => unit.label)).toEqual(['회의', '빈 시트', '숨김 안건']);
    expect(result.text).toContain('마지막 시트');
    expect(result.text).toContain('첫 시트');
    expect(result.report.warnings.join(' ')).toContain('계산 결과가 저장되지 않은 수식 셀 1개');
  });
});
