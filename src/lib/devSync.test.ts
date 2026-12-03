import { describe, it, expect, vi } from 'vitest';
import { applyDevChanges, type EditDocResult } from './devSync';
import type { DevChange } from './devHandoff';
import type { DocType } from '@/types';

function setup(docs: Partial<Record<DocType, string>>, edit: (b: Record<string, unknown>) => EditDocResult) {
  const store = { ...docs };
  const saved: { t: DocType; note: string; before: string }[] = [];
  const editDoc = vi.fn(async (b: Record<string, unknown>) => edit(b));
  const deps = {
    getDoc: (t: DocType) => store[t] ?? '',
    saveDoc: (t: DocType, before: string, after: string, note: string) => {
      saved.push({ t, note, before });
      store[t] = after;
    },
    editDoc,
  };
  return { store, saved, editDoc, deps };
}

const change: DevChange = { id: 'c1', title: '알림 시각', docs: ['prd'], change: '저녁 8시 → 9시', reason: '' };

describe('applyDevChanges', () => {
  it('지목 문서를 고치고, 옛 표현이 남은 다른 문서는 그 줄만 고친 뒤 이력을 남긴다', async () => {
    const { store, saved, editDoc, deps } = setup(
      { prd: '알림: 저녁 8시', wbs: '알림 8시 발송', 'api-spec': '무관' },
      (b) => (b.sweepOnly ? { mode: 'edit', content: '알림 9시 발송' } : { mode: 'edit', content: '알림: 저녁 9시', checkTerms: ['8시'] })
    );
    const r = await applyDevChanges([change], deps, { id: 'm', title: 't' });
    expect(r).toEqual([{ changeId: 'c1', title: '알림 시각', changed: ['prd', 'wbs'], note: undefined }]);
    expect(store).toMatchObject({ prd: '알림: 저녁 9시', wbs: '알림 9시 발송', 'api-spec': '무관' });
    expect(saved.map((s) => [s.t, s.before, s.note])).toEqual([
      ['prd', '알림: 저녁 8시', '개발 반영: 알림 시각'],
      ['wbs', '알림 8시 발송', '개발 반영: 알림 시각'],
    ]);
    // 옛 표현이 없는 api-spec은 호출조차 안 한다
    expect(editDoc.mock.calls.map((c) => c[0].docType)).toEqual(['prd', 'wbs']);
    expect(editDoc.mock.calls[1][0]).toMatchObject({ sweepOnly: true, checkTerms: ['8시'] });
  });

  it('문서를 지목하지 않으면 PRD, 바뀐 게 없으면 이유를 남긴다', async () => {
    const { saved, editDoc, deps } = setup({ prd: 'PRD' }, () => ({ mode: 'chat', reply: '이미 반영돼 있어요.' }));
    const r = await applyDevChanges([{ ...change, docs: [] }], deps, { id: 'm', title: 't' });
    expect(editDoc.mock.calls[0][0].docType).toBe('prd');
    expect(r[0]).toMatchObject({ changed: [], note: '이미 반영돼 있어요.' });
    expect(saved).toEqual([]);
  });

  it('없는 문서는 건너뛴다', async () => {
    const { editDoc, deps } = setup({ prd: 'PRD' }, () => ({ mode: 'edit', content: 'X' }));
    await applyDevChanges([{ ...change, docs: ['database'] }], deps, { id: 'm', title: 't' });
    expect(editDoc).not.toHaveBeenCalled();
  });
});
