// 두 모델이 같은 회의로 만든 문서를 상위 모델이 블라인드로 비교한다. 순서 편향을 없애려고 A/B, B/A 두 번 묻는다.
// 실행: OPENAI_API_KEY=... node audit/model-bench/judge.mjs <원문.txt> <A폴더> <B폴더> <결과.json> [판정모델=gpt-5.5]
import fs from 'node:fs';
import path from 'node:path';

const [transcriptPath, dirA, dirB, outPath, judge = 'gpt-5.5'] = process.argv.slice(2);
const transcript = fs.readFileSync(transcriptPath, 'utf8');
const types = fs.readdirSync(dirA).filter((f) => f.endsWith('.md') && fs.existsSync(path.join(dirB, f))).map((f) => f.slice(0, -3));

const SYSTEM = `당신은 기획 문서 심사위원입니다. 같은 회의 원문으로 서로 다른 AI가 만든 같은 종류의 문서 두 개를 비교합니다.
각 문서를 1~5점으로 평가하세요.
- accuracy: 회의 원문에 근거한 내용인가. 원문에 없는 수치·이름·결정을 사실처럼 쓰면 크게 감점("[확인 필요]"/"미정" 표기는 감점 아님).
- coverage: 이 문서 종류에 필요한 회의 논의 내용을 빠짐없이 담았는가.
- usefulness: 실무자가 바로 쓸 수 있는가(구조, 구체성, 일관성).
fabrications에는 원문에 없는데 사실처럼 쓴 내용, omissions에는 원문에 있는데 빠진 중요한 내용을 각각 최대 3개 짧게 적으세요.
JSON으로만 응답: {"first":{"accuracy":n,"coverage":n,"usefulness":n,"fabrications":[],"omissions":[]},"second":{...},"better":"first"|"second"|"tie","reason":"한두 문장"}`;

async function ask(docType, first, second) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: judge,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `문서 종류: ${docType}\n\n=== 회의 원문 ===\n${transcript}\n\n=== 첫 번째 문서 ===\n${first}\n\n=== 두 번째 문서 ===\n${second}` },
        ],
      }),
    });
    const j = await res.json();
    if (res.ok) return { verdict: JSON.parse(j.choices[0].message.content), usage: j.usage };
    if (attempt >= 3) throw new Error(`${docType}: ${res.status} ${JSON.stringify(j).slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 30_000));
  }
}

const results = [];
const jobs = types.flatMap((t) => [[t, 'AB'], [t, 'BA']]);
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < jobs.length) {
    const [t, order] = jobs[next++];
    const a = fs.readFileSync(path.join(dirA, `${t}.md`), 'utf8');
    const b = fs.readFileSync(path.join(dirB, `${t}.md`), 'utf8');
    const { verdict, usage } = order === 'AB' ? await ask(t, a, b) : await ask(t, b, a);
    const [A, B] = order === 'AB' ? [verdict.first, verdict.second] : [verdict.second, verdict.first];
    const better = verdict.better === 'tie' ? 'tie' : (verdict.better === 'first') === (order === 'AB') ? 'A' : 'B';
    results.push({ docType: t, order, A, B, better, reason: verdict.reason, usage });
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log(t, order, better);
  }
}));
