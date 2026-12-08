// 수정 JSON이 깨졌을 때 원문 JSON이 채팅에 그대로 뜨지 않고 패치 재요청으로 넘어가는지.
import { it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const llmComplete = vi.fn();
vi.mock('@/lib/llm', () => ({ llmComplete: (...a: unknown[]) => llmComplete(...a) }));
vi.mock('@/lib/apiAuth', () => ({ requireUser: vi.fn(async () => ({ user: { id: 'u1' } })) }));
vi.mock('@/lib/tokenUsage', () => ({ recordTokenUsage: vi.fn(async () => {}) }));
vi.mock('@/lib/usageMetering', () => ({
  ENFORCE_LIMIT: false, getCurrentPeriod: () => '2026-12', editCost: () => 0,
  editCreditsUsed: vi.fn(), getEditCreditLimit: vi.fn(), recordEditCredit: vi.fn(),
}));

import { POST } from './route';

it('깨진 edit JSON → 패치 재요청 결과를 돌려준다', async () => {
  const res = (text: string) => ({ text, provider: 'openai', model: 'm', usage: { inputTokens: 1, outputTokens: 1 } });
  llmComplete
    .mockResolvedValueOnce(res('{"mode":"edit","reply":"추가","patches":[{"append":"x"}}]}')) // 괄호 깨짐
    .mockResolvedValueOnce(res('{"mode":"edit","reply":"관리자 스토리 추가","patches":[{"append":"\\n## 관리자"}]}'));
  const r = await POST(new NextRequest('http://localhost/api/edit-doc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ docType: 'user-story', currentContent: '# 스토리\n본문', instruction: '관리자 스토리 2개 추가' }),
  }));
  const j = await r.json();
  expect(j.mode).toBe('edit');
  expect(j.content).toContain('## 관리자');
  expect(j.reply).not.toContain('"patches"');
});

it('검색 도구 없는 모델 → 리서치 답을 사실로 넘기지 않고 검색 없이 작성했다고 알린다', async () => {
  llmComplete.mockReset();
  const res = (text: string, webSearched = false) => ({ text, provider: 'openai', model: 'gpt-6-luna', webSearched });
  llmComplete
    .mockResolvedValueOnce(res('{"mode":"edit","needSearch":true,"searchQuery":"경쟁사","reply":"조사"}'))
    .mockResolvedValueOnce(res('- 가짜앱: 사용자 100만명'))
    .mockResolvedValueOnce(res('{"mode":"edit","reply":"추가","patches":[{"append":"\\n## 경쟁사"}]}'));
  const r = await POST(new NextRequest('http://localhost/api/edit-doc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ docType: 'prd', currentContent: '# PRD\n본문', instruction: '경쟁사 현황 추가' }),
  }));
  const j = await r.json();
  expect(j.searched).toBe(false);
  expect(j.reply).toContain('실시간 검색 없이');
  expect(llmComplete.mock.calls[2][0].prompt).not.toContain('가짜앱');
});
