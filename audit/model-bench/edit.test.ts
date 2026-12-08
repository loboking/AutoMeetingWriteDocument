// AI 문서 수정(edit-doc) 1회당 토큰·비용을 실제 모델로 실측한다. 대화·부분 수정·전체 다시 쓰기·검색 후 수정을 모두 포함.
// 실행: DOCS_DIR=<full.test 결과 폴더> EDIT_OUT=<결과 json> LLM_PROVIDER=openai OPENAI_MODEL=gpt-5.4-mini \
//   npx vitest run --config audit/model-bench/vitest.bench.config.ts audit/model-bench/edit.test.ts
import fs from 'node:fs';
import path from 'node:path';
import { it, vi, expect } from 'vitest';
import { NextRequest } from 'next/server';

const usageLog: { op: string; docType?: string; inputTokens: number; outputTokens: number; cachedInputTokens?: number }[] = [];
vi.mock('@/lib/apiAuth', () => ({ requireUser: vi.fn(async () => ({ user: { id: 'user-bench' } })) }));
vi.mock('@/lib/tokenUsage', () => ({
  recordTokenUsage: vi.fn(async (r: { op: string; docType?: string; usage?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number } }) => {
    usageLog.push({ op: r.op, docType: r.docType, inputTokens: r.usage?.inputTokens ?? 0, outputTokens: r.usage?.outputTokens ?? 0, cachedInputTokens: r.usage?.cachedInputTokens });
  }),
}));

import { POST as editDoc } from '@/app/api/edit-doc/route';

// 실제 사용자가 할 법한 요청. expect는 의도한 처리 방식(모델이 다르게 판단할 수 있어 기록만 한다).
const CASES = [
  { docType: 'prd', expect: 'chat', instruction: '이 기획서에서 가장 위험한 가정이 뭐야?' },
  { docType: 'prd', expect: 'patch', instruction: '출시 일정을 8주에서 10주로 바꾸고 관련 일정도 맞춰줘' },
  { docType: 'prd', expect: 'patch', instruction: '목표 지표 표에 "측정 방법" 열을 추가해줘' },
  { docType: 'feature-list', expect: 'patch', instruction: '바코드 스캔 기능은 2차로 미뤄줘' },
  { docType: 'feature-list', expect: 'patch', instruction: '각 기능에 담당자 칸을 넣고 비워둬' },
  { docType: 'wbs', expect: 'patch', instruction: 'QA 기간을 1주 늘려줘' },
  { docType: 'user-story', expect: 'patch', instruction: '관리자 사용자 스토리를 2개 추가해줘' },
  { docType: 'prd', expect: 'rewrite', instruction: '전체적으로 다시 검토해서 품질을 높여줘' },
  { docType: 'feature-list', expect: 'rewrite', instruction: '문서 전체를 더 간결하게 다시 써줘' },
  { docType: 'prd', expect: 'research', instruction: '국내 식단 기록 앱 경쟁사 현황을 실제 서비스 기준으로 추가해줘' },
] as const;

it('edit', async () => {
  const dir = path.resolve(process.env.DOCS_DIR!);
  const results: unknown[] = [];
  for (const c of CASES) {
    const currentContent = fs.readFileSync(path.join(dir, `${c.docType}.md`), 'utf8');
    const before = usageLog.length;
    const t0 = Date.now();
    const res = await editDoc(new NextRequest('http://localhost/api/edit-doc', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docType: c.docType, currentContent, instruction: c.instruction, title: '신규 모바일 식단 기록 앱 킥오프', meetingId: 'bench' }),
    }));
    const j = await res.json();
    const calls = usageLog.slice(before);
    results.push({
      ...c, status: res.status, mode: j.mode, rewritten: !!j.rewritten, searched: !!j.searched, partial: !!j.partial,
      changed: typeof j.content === 'string' && j.content !== currentContent, docChars: currentContent.length,
      seconds: (Date.now() - t0) / 1000, calls,
      ...(process.env.EDIT_SAVE_TEXT ? { reply: j.reply, content: j.content } : {}), // 품질 확인용(용량 커서 기본은 끔)
    });
    fs.writeFileSync(path.resolve(process.env.EDIT_OUT!), JSON.stringify(results, null, 2));
  }
  expect(results).toHaveLength(CASES.length);
}, 3_600_000);
