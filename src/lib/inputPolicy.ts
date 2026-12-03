// 서비스 접수 정책. 공급자의 이론상 한도나 처리 성공 보장을 의미하지 않는다.
export const MAX_TEXT_CHARS = 100_000;
export const MIN_TEXT_CHARS = 10;
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 500 * 1024 * 1024;

// JavaScript 문자열 길이 기준: 한글/영문 1, 일부 이모지 2. 앞뒤 공백은 제외.
export function validateTranscript(text: unknown): string | null {
  if (typeof text !== 'string' || !text.trim()) return '텍스트가 필요합니다.';
  if (text.trim().length > MAX_TEXT_CHARS) {
    return `텍스트는 최대 ${MAX_TEXT_CHARS.toLocaleString('ko-KR')}자까지 처리합니다. 내용을 나누어 입력해 주세요. 원문은 자동으로 자르지 않습니다.`;
  }
  return null;
}

export type DocumentFormat = 'txt' | 'md' | 'pdf' | 'docx' | 'xlsx';
const DOCUMENT_MIMES: Record<string, DocumentFormat> = {
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

export function documentFormat(file: { name: string; type: string }): DocumentFormat | null {
  const name = file.name.toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  const byMime = DOCUMENT_MIMES[file.type.toLowerCase().split(';')[0]];
  if (!ext) return byMime ?? null;
  const format = ext === 'markdown' ? 'md' : ext;
  if (!['txt', 'md', 'pdf', 'docx', 'xlsx'].includes(format)) return null;
  if (byMime && byMime !== 'txt' && byMime !== format) return null;
  return format as DocumentFormat;
}

export interface ExtractionUnit {
  label: string;
  characters: number;
}

export interface ExtractionReport {
  format: DocumentFormat;
  characters: number;
  units: ExtractionUnit[];
  warnings: string[];
}
