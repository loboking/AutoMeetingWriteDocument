// 한 곳의 수정이 문서 전체와 다른 문서들의 관련된 곳에 빠짐없이, 관련 없는 곳은 건드리지 않고 반영되는지 실측한다.
// 원본 문서에 AI 수정(edit-doc) → 같은 변경을 나머지 문서에 "관련 부분만 수정"으로 전파.
// 실행: DOCS_DIR=<full.test 결과 폴더> CONSIST_OUT=<결과 폴더> LLM_PROVIDER=openai OPENAI_MODEL=gpt-5.4-mini \
//   npx vitest run --config audit/model-bench/vitest.bench.config.ts audit/model-bench/consistency.test.ts
import fs from 'node:fs';
import path from 'node:path';
import { it, vi, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { diffLines } from '@/lib/lineDiff';
import { changeDetail } from '@/lib/editSweep';

const usageLog: { op: string; inputTokens: number; outputTokens: number; cachedInputTokens?: number }[] = [];
vi.mock('@/lib/apiAuth', () => ({ requireUser: vi.fn(async () => ({ user: { id: 'user-bench' } })) }));
vi.mock('@/lib/tokenUsage', () => ({
  recordTokenUsage: vi.fn(async (r: { op: string; usage?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number } }) => {
    usageLog.push({ op: r.op, inputTokens: r.usage?.inputTokens ?? 0, outputTokens: r.usage?.outputTokens ?? 0, cachedInputTokens: r.usage?.cachedInputTokens });
  }),
}));

import { POST as editDoc } from '@/app/api/edit-doc/route';

const SCENARIOS = [
  { id: 'schedule', source: 'prd', instruction: '출시 일정을 8주에서 10주로 바꾸고 관련된 일정(주차, 마일스톤, 베타·제출 시점)도 모두 맞춰줘', stale: /8\s?주(?!차)|8주차/g, fresh: /10\s?주/g },
  { id: 'barcode', source: 'feature-list', instruction: '바코드 스캔 기능은 MVP에서 빼고 2차로 미뤄줘', stale: /바코드/g, fresh: /2차/g },
] as const;

const count = (s: string, re: RegExp) => (s.match(new RegExp(re.source, 'g')) || []).length;

async function edit(docType: string, currentContent: string, instruction: string, extra: Record<string, unknown> = {}) {
  const before = usageLog.length;
  const res = await editDoc(new NextRequest('http://localhost/api/edit-doc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ docType, currentContent, instruction, title: '신규 모바일 식단 기록 앱 킥오프', meetingId: 'bench', ...extra }),
  }));
  const j = await res.json();
  const after = typeof j.content === 'string' ? j.content : currentContent;
  const d = diffLines(currentContent, after);
  return {
    after, reply: j.reply as string | undefined, checkTerms: (j.checkTerms ?? []) as string[],
    meta: { status: res.status, mode: j.mode, rewritten: !!j.rewritten, partial: !!j.partial,
      swept: j.swept ?? 0, remaining: j.remaining ?? [],
      linesAdded: d.filter((x) => x.op === 'add').length, linesRemoved: d.filter((x) => x.op === 'remove').length,
      calls: usageLog.slice(before) },
  };
}

it('consistency', async () => {
  const dir = path.resolve(process.env.DOCS_DIR!);
  const out = path.resolve(process.env.CONSIST_OUT!);
  fs.mkdirSync(out, { recursive: true });
  const docs = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => [f.replace(/\.md$/, ''), fs.readFileSync(path.join(dir, f), 'utf8')]));
  const report: unknown[] = [];

  for (const sc of SCENARIOS) {
    const rows: unknown[] = [];
    const src = await edit(sc.source, docs[sc.source], sc.instruction);
    fs.writeFileSync(`${out}/${sc.id}-${sc.source}.after.md`, src.after);
    rows.push({ doc: sc.source, role: 'source', checkTerms: src.checkTerms, staleBefore: count(docs[sc.source], sc.stale), staleAfter: count(src.after, sc.stale), freshAfter: count(src.after, sc.fresh), reply: src.reply, ...src.meta });

    // 앱과 같은 방식: 원본 수정이 돌려준 checkTerms로 다른 문서의 해당 줄만 고친다(sweepOnly).
    const terms = src.checkTerms.length ? src.checkTerms : null;
    for (const [docType, content] of Object.entries(docs)) {
      if (docType === sc.source || count(content, sc.stale) === 0 || !terms) continue;
      const r = await edit(docType, content, `${sc.source} 문서에서 바뀜: ${sc.instruction}`, { checkTerms: terms, sweepOnly: true, changeDetail: changeDetail(docs[sc.source], src.after) });
      fs.writeFileSync(`${out}/${sc.id}-${docType}.after.md`, r.after);
      rows.push({ doc: docType, role: 'cascade', staleBefore: count(content, sc.stale), staleAfter: count(r.after, sc.stale), freshAfter: count(r.after, sc.fresh), reply: r.reply, ...r.meta });
      fs.writeFileSync(`${out}/report.json`, JSON.stringify([...report, { scenario: sc.id, rows }], null, 2));
    }
    report.push({ scenario: sc.id, rows });
    fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  }
  expect(report).toHaveLength(SCENARIOS.length);
}, 3_600_000);
