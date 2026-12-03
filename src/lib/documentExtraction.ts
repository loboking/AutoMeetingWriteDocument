import { extractText, getDocumentProxy } from 'unpdf';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { MAX_TEXT_CHARS, type DocumentFormat, type ExtractionReport, type ExtractionUnit } from './inputPolicy';

export interface DocumentExtraction {
  text: string;
  report: ExtractionReport;
}

function checkLength(length: number) {
  if (length > MAX_TEXT_CHARS) {
    throw new Error('추출된 본문이 100,000자를 초과합니다. 페이지나 시트를 나누어 올려 주세요. 내용을 자동으로 자르지 않았습니다.');
  }
}

export async function extractDocument(buffer: Buffer, format: DocumentFormat): Promise<DocumentExtraction> {
  let text = '';
  let units: ExtractionUnit[] = [];
  const warnings: string[] = [];

  if (format === 'txt' || format === 'md') {
    const encoding = buffer[0] === 0xff && buffer[1] === 0xfe ? 'utf-16le'
      : buffer[0] === 0xfe && buffer[1] === 0xff ? 'utf-16be' : 'utf-8';
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(buffer);
      if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) throw new Error('binary');
    } catch {
      throw new Error('문자 인코딩을 읽지 못했습니다. TXT/MD를 UTF-8로 저장한 뒤 다시 올려 주세요. 깨진 글자를 대신 넣지 않았습니다.');
    }
    units = [{ label: '본문', characters: text.trim().length }];
    if (format === 'md') warnings.push('MD에 연결된 이미지·첨부파일·외부 링크의 내용은 읽지 않습니다.');
  } else if (format === 'pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    try {
      const result = await extractText(pdf, { mergePages: false });
      units = result.text.map((page, index) => ({ label: `${index + 1}페이지`, characters: page.trim().length }));
      const empty = units.filter((unit) => !unit.characters);
      if (empty.length === units.length) throw new Error('PDF에서 텍스트를 찾지 못했습니다. 스캔 PDF의 OCR은 현재 지원하지 않습니다.');
      if (empty.length) warnings.push(`텍스트를 찾지 못한 페이지 ${empty.length}개: ${empty.map((unit) => unit.label).join(', ')}. 빈 페이지이거나 스캔·이미지일 수 있습니다.`);
      warnings.push('이미지 속 글자·도표는 읽지 않습니다. 텍스트가 있는 페이지도 표·다단 편집의 읽기 순서를 원본과 대조해 주세요.');
      text = result.text.map((page, index) => `## ${index + 1}페이지\n${page.trim() || '[추출된 텍스트 없음]'}`).join('\n\n');
    } finally {
      await pdf.destroy();
    }
  } else if (format === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    text = result.value;
    units = [{ label: '문서 본문', characters: text.trim().length }];
    warnings.push('본문·표의 글자를 읽습니다. 이미지·도형 속 글자, 머리글·바닥글, 서식·표 배치는 보존하지 않습니다. 페이지별 완전성은 확인할 수 없습니다.');
    warnings.push(...result.messages.map((message) => `문서 변환 알림: ${message.message}`));
  } else {
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error('파일에서 XLSX 형식을 확인하지 못했습니다. 실제 XLSX 파일로 다시 저장해 주세요.');
    const workbook = XLSX.read(buffer, { type: 'buffer', sheetStubs: true });
    const parts: string[] = [];
    let missingFormulaValues = 0;
    let formulas = 0;
    let length = 0;
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      if (sheet?.['!ref']) {
        const range = XLSX.utils.decode_range(sheet['!ref']);
        if ((range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) > 500_000) {
          throw new Error(`「${name}」 시트 범위가 너무 큽니다. 필요한 셀 범위만 별도 파일로 저장해 주세요.`);
        }
      }
      for (const [address, cell] of Object.entries(sheet ?? {})) {
        if (address.startsWith('!') || !cell?.f) continue;
        formulas++;
        if (cell.t === 'z' || cell.v === undefined || cell.v === null) missingFormulaValues++;
      }
      const csv = sheet ? XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim() : '';
      units.push({ label: name, characters: csv.length });
      const part = `## ${name}\n${csv || '[추출된 셀 값 없음]'}`;
      length += part.length + (parts.length ? 7 : 0);
      checkLength(length);
      parts.push(part);
    }
    text = parts.join('\n\n---\n\n');
    warnings.push('숨김 시트를 포함한 모든 시트의 저장된 셀 값을 읽습니다. 이미지·차트·메모·표 배치는 포함하지 않습니다.');
    if (formulas) warnings.push(`수식 셀 ${formulas}개는 저장된 계산 결과만 사용합니다. 수식을 다시 계산하지 않으므로 최신 값인지 확인해 주세요.`);
    if (missingFormulaValues) warnings.push(`계산 결과가 저장되지 않은 수식 셀 ${missingFormulaValues}개가 있습니다. Excel에서 다시 계산하고 저장한 파일을 올려 주세요.`);
  }

  text = text.trim();
  if (!text || !units.some((unit) => unit.characters > 0)) throw new Error('파일에서 읽을 수 있는 본문을 찾지 못했습니다. 원본을 확인해 주세요.');
  checkLength(text.length);
  return { text, report: { format, characters: text.length, units, warnings } };
}
