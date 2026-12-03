// AI 개발 연계: ① 기획 문서를 AI 개발 도구(Claude Code·Codex·Cursor)가 바로 쓰는 묶음으로 내보내고,
// ② AI가 개발하며 남긴 변경 기록(docs/CHANGES.md)을 읽어 문서 수정 요청으로 바꾼다. 반영은 devSync.ts.
import { DOCUMENTS, topoSortLevels } from '@/lib/documentUtils';
import type { DocType } from '@/types';

export interface HandoffInput {
  id: string;
  title: string;
  docs: Partial<Record<DocType, string>>;
}

export interface HandoffFile {
  path: string;
  content: string;
}

const title = (t: DocType) => DOCUMENTS.find((d) => d.key === t)?.title ?? t;

// 위 문서(PRD)부터 아래 문서(테스트·배포) 순서
const ORDER: DocType[] = topoSortLevels().flat();

export const CHANGES_FORMAT = `## YYYY-MM-DD 한 줄 제목
- 문서: 바뀐 내용이 들어 있는 문서 키(쉼표로 여러 개). 예: api-spec, database
- 바뀐 것: 문서와 다르게 구현한 내용(전 → 후)
- 이유: 왜 바꿨는지`;

export function handoffFiles(input: HandoffInput): HandoffFile[] {
  const docs = ORDER.filter((t) => input.docs[t]?.trim()).map((t, i) => ({
    type: t,
    path: `docs/${String(i + 1).padStart(2, '0')}-${t}.md`,
  }));
  const list = docs.map((d) => `- \`${d.path}\` — ${title(d.type)} (키: \`${d.type}\`)`).join('\n');
  const agents = `# ${input.title}

이 저장소는 MeetingAutoDocs가 회의에서 만든 기획 문서로 개발합니다. 문서가 요구사항의 기준입니다.

## 문서 (위에서부터 읽기)
${list}

## 개발 규칙
1. 작업 전에 위 문서를 순서대로 읽고, 일정·범위는 WBS·기능 목록을 따릅니다.
2. **문서와 다르게 구현하거나 새로 결정한 것이 생기면 바로 \`docs/CHANGES.md\` 맨 아래에 아래 형식으로 한 항목씩 적습니다.** 문서 파일 자체는 고치지 않습니다(MeetingAutoDocs가 이 기록을 받아 관련 문서를 모두 고치고 이력으로 남깁니다).
3. 형식:

\`\`\`
${CHANGES_FORMAT}
\`\`\`

4. 문서에 없는 내용을 추측으로 정하지 말고, 정해야 하면 CHANGES.md에 결정과 이유를 남깁니다.
`;
  const changes = `# 개발 변경 기록

개발하면서 기획 문서와 달라진 것을 아래에 한 항목씩 추가하세요. 이 파일을 MeetingAutoDocs에 올리면 관련 문서가 모두 갱신되고 문서 이력에 "개발 반영"으로 남습니다.

형식:

${CHANGES_FORMAT}

---
`;
  return [
    { path: 'AGENTS.md', content: agents },
    { path: 'CLAUDE.md', content: agents },
    { path: 'docs/CHANGES.md', content: changes },
    ...docs.map((d) => ({ path: d.path, content: input.docs[d.type]! })),
    {
      path: 'docs/meeting-docs.json',
      content: JSON.stringify({ meetingId: input.id, title: input.title, exportedAt: new Date().toISOString(), docs: docs.map((d) => ({ type: d.type, file: d.path })) }, null, 2),
    },
  ];
}

// 브라우저: 묶음을 zip으로 내려받기
export async function downloadHandoffZip(input: HandoffInput): Promise<void> {
  const [{ default: JSZip }, { saveAs }] = await Promise.all([import('jszip'), import('file-saver')]);
  const zip = new JSZip();
  for (const f of handoffFiles(input)) zip.file(f.path, f.content);
  saveAs(await zip.generateAsync({ type: 'blob' }), `${input.title || 'meeting-docs'}-AI개발.zip`);
}

export interface DevChange {
  id: string; // 내용 해시 — 같은 항목을 두 번 반영하지 않게
  title: string;
  docs: DocType[];
  change: string;
  reason: string;
}

// "api-spec", "API 명세서" 둘 다 받는다
export function docTypeFromLabel(label: string): DocType | null {
  const squash = (x: string) => x.toLowerCase().replace(/[\s`'"]/g, '');
  const s = squash(label);
  if (!s) return null;
  const hit = DOCUMENTS.find((d) => d.key === s || squash(d.title) === s) ?? DOCUMENTS.find((d) => s.includes(squash(d.title)));
  return hit?.key ?? null;
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// 항목 값. 다음 줄이 "- 키:"가 아니면 이어지는 줄로 본다(키에 공백 허용: "바뀐 것").
const field = (body: string, name: string) =>
  body.match(new RegExp(`^\\s*[-*]\\s*${name}\\s*[:：]\\s*(.+(?:\\n(?!\\s*[-*]\\s*[^:：\\n]{1,12}[:：]).+)*)`, 'm'))?.[1].trim() ?? '';

// CHANGES.md → 항목 목록. "## " 제목 단위. 형식(문서/바뀐 것/이유)이 없으면 본문 전체를 바뀐 것으로 본다.
export function parseChanges(md: string): DevChange[] {
  const out: DevChange[] = [];
  for (const block of md.split(/^##\s+/m).slice(1)) {
    const [head, ...rest] = block.split('\n');
    const body = rest.join('\n').split(/^---\s*$/m)[0];
    const t = head.trim();
    if (!t || t.startsWith('YYYY')) continue; // 형식 예시는 건너뛴다
    const change = field(body, '바뀐\\s*것') || body.replace(/^\s*[-*]\s*(문서|이유)\s*[:：].*$/gm, '').trim();
    if (!change) continue;
    const docs = [...new Set(field(body, '문서').split(/[,，、]/).map(docTypeFromLabel).filter((d): d is DocType => !!d))];
    const reason = field(body, '이유');
    out.push({ id: hash(`${t}\n${change}\n${reason}`), title: t, docs, change, reason });
  }
  return out;
}
