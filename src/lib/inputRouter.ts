// 업로드 파일을 입력 종류로 분류한다. page.tsx가 음성↔텍스트를 올바른 API로 보내는 근거.
// 규칙: MIME(audio/*) 우선 → 확장자(음성) → 확장자(텍스트) → unsupported.

import { documentFormat } from './inputPolicy';

export type InputKind = 'audio' | 'text' | 'unsupported';

// <input accept> 힌트(파일 선택창 필터용). 실제 분류는 routeInputFile이 담당하므로
// 이 문자열은 UX 편의일 뿐 보안/정합성 기준이 아니다. 업로드 입력창 전체가 공유.
export const FILE_ACCEPT_TYPES =
  '.mp3,.wav,.webm,.m4a,.ogg,.oga,.flac,.aac,.mp4,.txt,.md,.markdown,.pdf,.docx,.xlsx';

const AUDIO_EXT = new Set(['mp3', 'wav', 'webm', 'm4a', 'ogg', 'oga', 'flac', 'aac', 'mp4']);

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function routeInputFile(file: { name: string; type: string }): InputKind {
  const type = (file.type || '').toLowerCase();
  // MIME 우선 (확장자가 엉뚱해도 실제 콘텐츠 타입을 신뢰)
  if (type.startsWith('audio/')) return 'audio';
  if (documentFormat(file)) return 'text';

  const ext = extOf(file.name || '');
  if (AUDIO_EXT.has(ext)) return 'audio';
  return 'unsupported'; // pptx/doc/xls 등은 여기로
}
