import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
vi.mock('@/lib/apiAuth', () => ({ requireUser: vi.fn(async () => ({ user: { id: 'test' } })) }));
vi.mock('@/lib/llm', () => ({ llmComplete: vi.fn() }));
vi.mock('@/lib/tokenUsage', () => ({ recordTokenUsage: vi.fn() }));
import { llmComplete } from '@/lib/llm';
import { POST } from './route';
const summary = { overview: '검증용 요약', keyPoints: [], decisions: [], actionItems: [] };
const request = (text: unknown) => new NextRequest('http://localhost/api/summarize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(llmComplete).mockResolvedValue({ text: JSON.stringify(summary), provider: 'zai', model: 'fixture' });
});

describe('summary input and failure handling', () => {
  it('rejects overlong or invalid input before calling a model', async () => {
    for (const text of ['가'.repeat(100001), 123, null, '   ']) expect((await POST(request(text))).status).toBe(400);
    expect(llmComplete).not.toHaveBeenCalled();
  });
  it('processes every chunk of an accepted 100,000-character single line', async () => {
    const text = '가'.repeat(100000);
    expect((await POST(request(text))).status).toBe(200);
    expect(llmComplete).toHaveBeenCalledTimes(10);
    const input = vi.mocked(llmComplete).mock.calls.map(([args]) => args.prompt.match(/```\n([\s\S]*?)\n```/)![1]).join('');
    expect(input).toBe(text);
  });
  it('returns failure if any chunk fails, never a successful partial or mock summary', async () => {
    vi.mocked(llmComplete).mockRejectedValueOnce(new Error('provider unavailable'));
    const res = await POST(request('실제 회의의 발언입니다.'));
    expect(res.status).toBe(500);
    expect((await res.json()).summary).toBeUndefined();
  });
});
