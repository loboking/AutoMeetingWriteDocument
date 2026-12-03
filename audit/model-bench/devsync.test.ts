// AI 개발 결과(CHANGES.md)를 실제 모델로 문서 14종에 반영하고 결과를 남긴다(src/lib/devSync.ts + /api/edit-doc).
// 실행: DOCS_DIR=audit/model-bench/full-luna DEVSYNC_OUT=<결과 폴더> LLM_PROVIDER=openai OPENAI_MODEL=gpt-6-luna \
//   npx vitest run --config audit/model-bench/vitest.bench.config.ts audit/model-bench/devsync.test.ts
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

import { POST as editDocRoute } from '@/app/api/edit-doc/route';
import { DOCUMENTS } from '@/lib/documentUtils';
import { parseChanges } from '@/lib/devHandoff';
import { applyDevChanges } from '@/lib/devSync';
import type { DocType } from '@/types';

export const CHANGES_MD = `# 개발 변경 기록

## 2026-12-10 기본 알림 시각 변경
- 문서: feature-list, database
- 바뀐 것: 기본 기록 알림 시각을 저녁 8시(20:00)에서 저녁 9시(21:00)로 확정. 사용자는 설정에서 바꿀 수 있음
- 이유: 베타 사용자 피드백(저녁 식사 후 기록)

## 2026-12-12 로그인 방식 확정
- 문서: api-spec, database
- 바뀐 것: 1차 로그인은 이메일과 Google만 구현. Apple 로그인은 iOS 출시 심사 때 2차로 추가. 게스트 시작은 하지 않음
- 이유: 8주 일정 안에 인증 테스트 범위를 줄이기 위해
`;

it('devsync', async () => {
  const dir = path.resolve(process.env.DOCS_DIR!);
  const out = path.resolve(process.env.DEVSYNC_OUT!);
  fs.mkdirSync(out, { recursive: true });
  const docs: Partial<Record<DocType, string>> = {};
  for (const d of DOCUMENTS) {
    const f = path.join(dir, `${d.key}.md`);
    if (fs.existsSync(f)) docs[d.key] = fs.readFileSync(f, 'utf8');
  }
  const log: string[] = [];
  const calls: unknown[] = [];
  const t0 = Date.now();
  const reports = await applyDevChanges(parseChanges(CHANGES_MD), {
    getDoc: (t) => docs[t] ?? '',
    saveDoc: (t, _before, after) => { docs[t] = after; },
    editDoc: async (body) => {
      const res = await editDocRoute(new NextRequest('http://localhost/api/edit-doc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      const j = await res.json();
      calls.push({ docType: body.docType, sweepOnly: !!body.sweepOnly, mode: j.mode, checkTerms: j.checkTerms, topicTerms: j.topicTerms, reply: j.reply });
      return j;
    },
    onProgress: (m) => log.push(m),
  }, { id: 'bench', title: '신규 모바일 식단 기록 앱 킥오프' });
  for (const [t, c] of Object.entries(docs)) fs.writeFileSync(path.join(out, `${t}.md`), c!);
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ seconds: (Date.now() - t0) / 1000, reports, calls, log, usageLog }, null, 2));
  expect(reports).toHaveLength(2);
}, 3_600_000);
