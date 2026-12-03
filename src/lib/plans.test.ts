import { describe, it, expect } from 'vitest';
import { getPlanLimit } from './plans';

// 요금제 한도 = 월 녹음 시간(분). 2026-12-03 결정: Free 1시간, Pro 15시간, Team 80시간.
describe('getPlanLimit', () => {
  it('플랜별 월 녹음 분', () => {
    expect(getPlanLimit('free')).toBe(60);
    expect(getPlanLimit('pro')).toBe(900);
    expect(getPlanLimit('team')).toBe(4800);
  });
  it('알 수 없는 플랜은 free', () => {
    expect(getPlanLimit('enterprise')).toBe(60);
  });
});
