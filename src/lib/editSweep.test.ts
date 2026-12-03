import { describe, it, expect } from 'vitest';
import { findHits, applyLineEdits, sweep, termRegex, cleanTerms, changeDetail } from './editSweep';

const DOC = ['# 개요', '8주 안에 출시', '18주 아님', '## 일정', '| 출시 | 8 주차 |', '7.8 주간 리포트', '끝'].join('\n');

describe('editSweep', () => {
  it('숫자 경계와 공백 차이를 처리한다', () => {
    expect(termRegex('8주').test('18주')).toBe(false);
    expect(termRegex('8주').test('7.8 주간')).toBe(false);
    expect(termRegex('8주').test('8 주차')).toBe(true);
    expect(findHits(DOC, ['8주']).map((h) => [h.n, h.heading])).toEqual([[2, '개요'], [5, '일정']]);
  });

  it('허용된 줄만 교체하고 빈 문자열은 삭제', () => {
    const r = applyLineEdits('a\nb\nc', [{ n: 2, text: 'B' }, { n: 3, text: 'X' }, { n: 1, text: '' }], new Set([1, 2]));
    expect(r).toEqual({ content: 'B\nc', applied: 2 });
  });

  it('cleanTerms는 문자열만, 중복 제거, 1글자 제외', () => {
    expect(cleanTerms(['8주', '8주', 'x', 3, ' 바코드 '])).toEqual(['8주', '바코드']);
    expect(cleanTerms('8주')).toEqual([]);
  });

  it('2회차는 남겨둔 줄만 다시 묻고, 남은 줄을 돌려준다', async () => {
    const asked: string[] = [];
    const r = await sweep(DOC, ['8주'], '8주→10주', async (prompt) => {
      asked.push(prompt);
      return asked.length === 1 ? { lines: [{ n: 2, text: '[2] 10주 안에 출시' }] } : { lines: [] };
    }, '- 8주\n+ 10주');
    expect(r.content.split('\n')[1]).toBe('10주 안에 출시');
    expect(r.applied).toBe(1);
    expect(r.remaining.map((h) => h.n)).toEqual([5]);
    expect(asked[1]).toContain('[5]');
    expect(asked[1]).not.toContain('[2]');
    expect(asked[0]).toContain('+ 10주');
  });

  it('changeDetail은 바뀐 줄만 -/+로', () => {
    expect(changeDetail('a\n8주\nc', 'a\n10주\nc')).toBe('- 8주\n+ 10주');
  });

  it('위치는 묶음 제목으로만 보내고, 줄 번호를 따라 쓰면 뗀다', async () => {
    let prompt = '';
    const r = await sweep(DOC, ['8주'], 'x', async (p) => { prompt ||= p; return { lines: [{ n: 5, text: '[5] | 출시 | 10주차 |' }] }; });
    expect(prompt).toContain('== 위치: 일정 ==\n[5] | 출시 | 8 주차 |');
    expect(r.content.split('\n')[4]).toBe('| 출시 | 10주차 |');
  });

  it('주제어 줄은 1회차에만 묻고 남은 줄로 세지 않는다', async () => {
    const doc = ['인증 제공자 미정', '로그인 방식은 이메일·Google', '무관'].join('\n');
    let calls = 0;
    const r = await sweep(doc, [], '로그인 확정', async (p) => {
      calls++;
      expect(p).toContain('주제어: 인증 제공자, 로그인 방식');
      return { lines: [{ n: 1, text: '인증 제공자: 이메일·Google' }] };
    }, '', ['인증 제공자', '로그인 방식']);
    expect(r).toEqual({ content: '인증 제공자: 이메일·Google\n로그인 방식은 이메일·Google\n무관', applied: 1, remaining: [] });
    expect(calls).toBe(1);
  });

  it('한국어 줄을 다른 언어로 바꾼 수정은 버린다', () => {
    const r = applyLineEdits('인증 제공자 미확정\nKeep english', [{ n: 1, text: 'Внешний поставщик аутентификации' }, { n: 2, text: 'Changed english' }], new Set([1, 2]));
    expect(r).toEqual({ content: '인증 제공자 미확정\nChanged english', applied: 1 });
  });
});
