import { describe, it, expect } from 'vitest';
import { handoffFiles, parseChanges, docTypeFromLabel } from './devHandoff';

describe('handoffFiles', () => {
  it('문서를 위→아래 순서로, 안내 파일·변경 기록 양식과 함께 묶는다', () => {
    const files = handoffFiles({ id: 'm1', title: '식단 앱', docs: { 'api-spec': 'API', prd: 'PRD', database: '' } });
    const paths = files.map((f) => f.path);
    expect(paths).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/CHANGES.md', 'docs/01-prd.md', 'docs/02-api-spec.md', 'docs/meeting-docs.json']);
    expect(files[0].content).toContain('docs/CHANGES.md');
    expect(files[0].content).toContain('`docs/01-prd.md`');
    expect(JSON.parse(files[5].content).meetingId).toBe('m1');
  });
});

describe('parseChanges', () => {
  const md = `# 개발 변경 기록

형식:

## YYYY-MM-DD 한 줄 제목
- 문서: api-spec
- 바뀐 것: 예시
- 이유: 예시

---

## 2026-12-03 로그인 방식 변경
- 문서: api-spec, DB 설계, 없는문서
- 바뀐 것: 이메일 로그인 → 카카오 로그인
  (이메일 가입 API 삭제)
- 이유: 가입 이탈

## 알림 채널
- 문서: wbs
- 바뀐 것: 푸시만 → 푸시와 이메일

## 알림 시각
기본 알림을 저녁 8시에서 9시로 바꿈
`;
  const out = parseChanges(md);
  it('형식 예시는 건너뛰고 항목을 읽는다', () => {
    expect(out.map((c) => c.title)).toEqual(['2026-12-03 로그인 방식 변경', '알림 채널', '알림 시각']);
    expect(out[1].docs).toEqual(['wbs']); // 다음 줄 "바뀐 것:"이 문서 값에 붙지 않는다
  });
  it('문서 키·한글 이름을 모두 알아보고 모르는 이름은 버린다', () => {
    expect(out[0].docs).toEqual(['api-spec', 'database']);
    expect(out[0].change).toBe('이메일 로그인 → 카카오 로그인\n  (이메일 가입 API 삭제)');
    expect(out[0].reason).toBe('가입 이탈');
  });
  it('형식이 없으면 본문 전체를 바뀐 것으로 본다', () => {
    expect(out[2]).toMatchObject({ docs: [], change: '기본 알림을 저녁 8시에서 9시로 바꿈', reason: '' });
  });
  it('같은 내용이면 같은 id(중복 반영 방지)', () => {
    expect(parseChanges(md)[0].id).toBe(out[0].id);
    expect(out[0].id).not.toBe(out[2].id);
  });
  it('docTypeFromLabel', () => {
    expect(docTypeFromLabel('`wbs`')).toBe('wbs');
    expect(docTypeFromLabel('')).toBeNull();
  });
});
