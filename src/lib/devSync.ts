// AI 개발 결과(CHANGES.md 항목)를 기획 문서에 반영한다. 화면과 무관하게 의존성 주입으로 동작(테스트·UI 공용).
// 항목마다: ① 지목된 문서를 /api/edit-doc로 수정 → ② 옛 표현(checkTerms)이 남은 다른 문서를 줄 단위로 고침(sweepOnly).
// 바뀐 문서는 모두 이전 버전을 'dev-sync' 이력으로 남긴다. DocAssistant의 수정·전파와 같은 API를 쓴다.
import { DOCUMENTS } from '@/lib/documentUtils';
import { changeDetail, findHits, withUnsettled } from '@/lib/editSweep';
import type { DevChange } from '@/lib/devHandoff';
import type { DocType } from '@/types';

export interface EditDocResult {
  mode?: string;
  content?: string;
  checkTerms?: string[];
  topicTerms?: string[];
  reply?: string;
  error?: string;
}

export interface DevSyncDeps {
  getDoc: (t: DocType) => string;
  // 이전 내용을 이력으로 남기고 새 내용으로 바꾼다
  saveDoc: (t: DocType, before: string, after: string, note: string) => void;
  editDoc: (body: Record<string, unknown>) => Promise<EditDocResult>;
  onProgress?: (msg: string) => void;
}

export interface DevSyncReport {
  changeId: string;
  title: string;
  changed: DocType[]; // 고친 문서
  note?: string; // 고친 문서가 없을 때 이유
}

const title = (t: DocType) => DOCUMENTS.find((d) => d.key === t)?.title ?? t;

export function changeInstruction(c: DevChange): string {
  return `개발하면서 바뀐 내용을 이 문서에 반영해 줘. 바뀐 것: ${c.change}${c.reason ? ` (이유: ${c.reason})` : ''}. 관련된 곳은 모두 맞춰 고쳐.`;
}

export async function applyDevChanges(changes: DevChange[], deps: DevSyncDeps, meeting: { id: string; title: string }): Promise<DevSyncReport[]> {
  const reports: DevSyncReport[] = [];
  for (const c of changes) {
    const note = `개발 반영: ${c.title}`;
    const instruction = changeInstruction(c);
    const changed: DocType[] = [];
    // 문서를 지목하지 않았으면 PRD부터(PRD에서 바뀐 표현이 다른 문서로 전파된다)
    const targets = (c.docs.length ? c.docs : (['prd'] as DocType[])).filter((t) => deps.getDoc(t).trim());
    let reply = '';
    // 앞 문서에서 나온 옛 표현·주제어를 다음 지목 문서에도 넘긴다(두 번째 문서에서 다른 말로 쓴 줄도 잡게)
    const acc = { terms: [] as string[], topics: [] as string[] };
    for (const t of targets) {
      deps.onProgress?.(`${c.title} → ${title(t)} 수정 중`);
      const before = deps.getDoc(t);
      const r = await deps.editDoc({ docType: t, currentContent: before, instruction, checkTerms: acc.terms, topicTerms: acc.topics, title: meeting.title, meetingId: meeting.id });
      reply = r.reply || r.error || reply;
      if (r.mode !== 'edit' || typeof r.content !== 'string' || r.content.trim() === before.trim()) continue;
      deps.saveDoc(t, before, r.content, note);
      changed.push(t);
      // 옛 표현(또는 바뀐 결정의 주제어)이 있는 다른 문서는 그 줄만 고친다
      const terms = (r.checkTerms ?? []).filter(Boolean);
      const topics = (r.topicTerms ?? []).filter(Boolean);
      acc.terms = [...new Set([...acc.terms, ...terms])];
      acc.topics = [...new Set([...acc.topics, ...topics])];
      if (!terms.length && !topics.length) continue;
      const detail = changeDetail(before, r.content);
      for (const d of DOCUMENTS.map((x) => x.key)) {
        if (d === t || targets.includes(d)) continue;
        const cur = deps.getDoc(d);
        if (!findHits(cur, [...terms, ...withUnsettled(topics)]).length) continue;
        deps.onProgress?.(`${c.title} → ${title(d)} 관련된 곳 고치는 중`);
        const s = await deps.editDoc({ docType: d, currentContent: cur, instruction: `${title(t)} 문서에서 바뀜: ${instruction}`, checkTerms: terms, topicTerms: topics, changeDetail: detail, sweepOnly: true, title: meeting.title, meetingId: meeting.id });
        if (s.mode === 'edit' && typeof s.content === 'string' && s.content !== cur) {
          deps.saveDoc(d, cur, s.content, note);
          if (!changed.includes(d)) changed.push(d);
        }
      }
    }
    reports.push({ changeId: c.id, title: c.title, changed, note: changed.length ? undefined : reply || '바꿀 곳을 찾지 못했어요.' });
  }
  return reports;
}
