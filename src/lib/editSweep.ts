import { diffLines } from './lineDiff';

// 수정 누락 방지: 변경으로 낡게 되는 옛 표현(checkTerms)이 남은 줄을 코드로 전부 찾아,
// AI가 줄마다 "고침/그대로"를 판정하게 한다. 모델이 긴 문서에서 관련 위치를 기억으로 고르다 빠뜨리는 문제 대응.

export interface SweepHit {
  n: number; // 1부터 시작하는 줄 번호
  heading: string; // 가장 가까운 위 제목(맥락)
  text: string;
}

export interface LineEdit {
  n: number;
  text: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "8주" → 18주는 제외, "8 주"는 포함. 공백 차이는 무시.
export function termRegex(term: string): RegExp {
  // 숫자와 글자 사이 공백 유무("8주"/"8 주")도 같은 표현으로 본다.
  const body = escape(term.trim().replace(/(\d)(?=[^\d\s.,])|([^\d\s.,])(?=\d)/g, '$1$2 ')).replace(/\s+/g, '\\s*');
  const lead = /^\d/.test(term.trim()) ? '(?<![\\d.])' : '';
  const tail = /\d$/.test(term.trim()) ? '(?!\\d)' : '';
  return new RegExp(lead + body + tail);
}

// 결정이 바뀌는 변경(주제어가 있을 때)은 "미정" 류 줄도 모두 후보로 본다. 모델이 고른 주제어와 다른 말로 쓴 줄
// ("제공자 범위 미정", "게스트 정책에 따라 미정")까지 잡기 위해서다. 관련 여부는 줄 검토 모델이 판단한다.
export const UNSETTLED = ['미정', '미확정', '확정되지', '확정 필요'];
export const withUnsettled = (topics: string[]): string[] => (topics.length ? [...new Set([...topics, ...UNSETTLED])] : []);

export function cleanTerms(terms: unknown): string[] {
  if (!Array.isArray(terms)) return [];
  return [...new Set(terms.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter((t) => t.length >= 2))].slice(0, 10);
}

export function findHits(content: string, terms: string[], only?: Set<number>): SweepHit[] {
  const res = terms.map(termRegex);
  if (!res.length) return [];
  const hits: SweepHit[] = [];
  let heading = '';
  content.split('\n').forEach((line, i) => {
    if (/^#{1,6}\s/.test(line)) heading = line.replace(/^#+\s*/, '').trim();
    if ((!only || only.has(i + 1)) && res.some((re) => re.test(line))) hits.push({ n: i + 1, heading, text: line });
  });
  return hits;
}

const HANGUL = /[가-힣]/g;
// 한국어 줄을 다른 언어로 바꿔 버리는 모델 실수 차단(실측: 줄 하나가 러시아어로 바뀜).
// 원래 줄에 한글이 있었는데 고친 줄에서 한글 비중이 절반 아래로 떨어지면 버린다. 삭제('')는 허용.
export function keepsLanguage(before: string, after: string): boolean {
  if (after === '') return true;
  const ratio = (x: string) => (x.match(HANGUL)?.length ?? 0) / Math.max(1, x.replace(/\s/g, '').length);
  return ratio(before) === 0 || ratio(after) >= ratio(before) / 2;
}

// 줄 단위 교체. 범위 밖·없는 번호는 무시. 빈 문자열이면 그 줄 삭제.
export function applyLineEdits(content: string, edits: LineEdit[], allowed: Set<number>): { content: string; applied: number } {
  const lines = content.split('\n');
  let applied = 0;
  const byLine = new Map<number, string>();
  for (const e of edits) {
    if (Number.isInteger(e?.n) && typeof e.text === 'string' && allowed.has(e.n) && lines[e.n - 1] !== e.text && keepsLanguage(lines[e.n - 1], e.text)) byLine.set(e.n, e.text);
  }
  const out: string[] = [];
  lines.forEach((line, i) => {
    const t = byLine.get(i + 1);
    if (t === undefined) return void out.push(line);
    applied++;
    if (t !== '') out.push(t);
  });
  return { content: out.join('\n'), applied };
}

// 원본에서 실제로 바뀐 줄(-/+). 줄마다 따로 고칠 때 새 값을 서로 맞추는 기준으로 쓴다.
export function changeDetail(before: string, after: string, max = 3000): string {
  const out = diffLines(before, after).filter((d) => d.op !== 'equal' && d.text.trim()).map((d) => `${d.op === 'add' ? '+' : '-'} ${d.text}`).join('\n');
  return out.length > max ? `${out.slice(0, max)}\n…` : out;
}

// 위치는 줄 앞에 붙이지 않고 묶음 제목으로만 준다(모델이 줄 앞 표시를 본문에 따라 쓰는 일 방지).
export function renderHits(hits: SweepHit[]): string {
  const out: string[] = [];
  let last: string | null = null;
  for (const h of hits) {
    if (h.heading !== last) out.push(`== 위치: ${h.heading || '머리말'} ==`);
    last = h.heading;
    out.push(`[${h.n}] ${h.text}`);
  }
  return out.join('\n');
}

export type SweepAsk = (prompt: string, system: string) => Promise<{ lines?: LineEdit[] } | null>;

const SYSTEM = [
  '당신은 문서 일관성 검토자입니다. 사용자가 문서에 어떤 변경을 했고, 아래는 그 변경 이후에도 옛 표현이 남아 있는 줄 목록입니다.',
  '각 줄이 이번 변경과 관련 있으면 변경에 맞게 고친 "줄 전체"를, 관련 없으면(다른 뜻·다른 수치·변경 이력 설명 등) 아무것도 내지 마세요.',
  '"기준 변경"에 나온 새 값을 그대로 따르세요. 줄마다 새 값을 따로 추정하지 말고, 모든 줄이 기준 변경과 서로 어긋나지 않게 맞추세요(예: 전체 10주인데 11주차가 나오면 안 됨).',
  '일정이 늘거나 줄면 그 일정에 딸린 주차·기간·마일스톤도 함께 맞추세요. 표의 줄이면 표 형식(| 구분)을 그대로 유지하세요.',
  '"== 위치 ==" 줄은 참고용 제목입니다. text에는 줄 번호 [n]이나 위치를 넣지 말고, 문서에 들어갈 원래 줄 내용만 넣으세요.',
  '아래 JSON으로만 응답(설명·코드펜스 없이): {"lines":[{"n":줄번호,"text":"고친 줄 전체"}]}',
  '"미정"·"미확정"으로 찾은 줄은 이번 변경이 정한 바로 그 대상(같은 기능·정책)이 미정이라고 말할 때만 고치세요. 다른 대상의 미정(예: 다른 기능, 토큰 정책, 공급처)은 절대 건드리지 마세요.',
  '"주제어"로 찾은 줄은 옛 표현이 없어도 이번 변경 전 상태(예: 미정·검토 중·다른 선택지)를 말하고 있으면 기준 변경에 맞게 고치고, 이미 맞거나 다른 이야기면 내지 마세요.',
  '고친 줄은 원래 줄과 같은 언어(한국어 문서면 한국어)로 쓰세요.',
  'JSON 문자열 안의 따옴표는 \\"로 이스케이프한다.',
].join('\n');

const CHUNK = 120;

// 최대 2회: 1회차는 모든 줄 판정, 2회차는 남겨둔 줄만 다시 확인. 남은 줄은 사용자에게 보여줄 목록으로 반환.
// topics(주제어, 예: "인증 제공자"): 옛 값과 다른 말로 쓴 줄("제공자 미정")을 잡으려고 1회차에만 함께 찾는다.
// 주제어 줄은 고친 뒤에도 주제어가 남으므로 2회차·남은 줄 집계에서는 뺀다.
export async function sweep(content: string, terms: string[], change: string, ask: SweepAsk, detail = '', topics: string[] = []): Promise<{ content: string; applied: number; remaining: SweepHit[] }> {
  let applied = 0;
  let only: Set<number> | undefined;
  for (let pass = 0; pass < 2; pass++) {
    const hits = findHits(content, pass === 0 ? [...terms, ...topics] : terms, only);
    if (!hits.length) return { content, applied, remaining: [] };
    const note = pass === 0 ? '' : '\n이 줄들은 앞선 검토에서 그대로 둔 줄입니다. 정말 이번 변경과 무관한지 한 번 더 확인하세요.';
    let edits: LineEdit[] = [];
    for (let i = 0; i < hits.length; i += CHUNK) {
      const part = hits.slice(i, i + CHUNK);
      const base = detail ? `\n기준 변경(원본에서 실제로 바뀐 줄):\n${detail}` : '';
      const topicNote = pass === 0 && topics.length ? `\n주제어: ${topics.join(', ')}` : '';
      const r = await ask(`이번 변경: ${change}${base}\n옛 표현: ${terms.join(', ') || '(없음)'}${topicNote}${note}\n\n줄 목록:\n${renderHits(part)}`, SYSTEM);
      // 모델이 줄 번호 "[n] "를 본문에 따라 쓰는 경우 제거
      if (Array.isArray(r?.lines)) edits = edits.concat(r.lines.map((e) => (typeof e?.text === 'string' ? { ...e, text: e.text.replace(/^\[\d+\]\s*/, '') } : e)));
    }
    const res = applyLineEdits(content, edits, new Set(hits.map((h) => h.n)));
    content = res.content;
    applied += res.applied;
    if (res.applied === 0 && pass > 0) break;
    // 줄 삭제가 있으면 번호가 밀리므로 2회차는 전체를 다시 찾는다.
    only = edits.some((e) => e.text === '') ? undefined : new Set(findHits(content, terms).map((h) => h.n));
  }
  return { content, applied, remaining: findHits(content, terms) };
}
