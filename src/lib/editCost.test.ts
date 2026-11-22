import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: null }));
import { editCost } from './usageMetering';

describe('editCost', () => {
  it('결과별 차감량', () => {
    expect(editCost({ mode: 'edit', content: 'x', provider: 'openai' }, false)).toBe(0.5);
    expect(editCost({ mode: 'edit', content: 'x', rewritten: true }, false)).toBe(1);
    expect(editCost({ mode: 'chat', reply: 'a', provider: 'openai' } as never, false)).toBe(0.2);
    expect(editCost({ mode: 'chat' }, false)).toBe(0); // 오류 안내
    expect(editCost({ mode: 'edit', content: 'x' }, true)).toBe(0.1);
    expect(editCost({ mode: 'chat' }, true)).toBe(0); // 바꿀 곳 없음
    expect(editCost(null, false)).toBe(0);
  });
});
