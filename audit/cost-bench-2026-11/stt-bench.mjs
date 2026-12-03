// 전사 모델 비교: 앱 녹음 형식(.aac ADTS 16kHz 모노 32kbps) 그대로 여러 모델에 보내 글자 오류율(CER)과 비용을 잰다.
// 실행: set -a; . ./.env.local; set +a; node audit/cost-bench-2026-11/stt-bench.mjs <참조.txt> <결과.json> <음성.aac>...
// 운영과 같게 보낸다: OpenAI는 .aac를 audio/mp4(m4a) 이름으로(src/lib/stt/factory.ts), Gemini는 같은 프롬프트·temperature 0.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [refPath, outPath, ...audios] = process.argv.slice(2);
const KRW = 1400;

// 화자 라벨·문장부호·공백을 지우고 글자만 비교
export const norm = (s) =>
  s.replace(/^\s*(\[[^\]]*\]\s*)?[^:\n]{1,12}:\s*/gm, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

export function cer(ref, hyp) {
  const a = [...ref], b = [...hyp];
  let prev = new Int32Array(b.length + 1).map((_, j) => j), cur = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[b.length] / a.length;
}

const OPENAI = {
  'whisper-1': { perMin: 0.006 },
  'gpt-4o-mini-transcribe': { perMin: 0.003 },
  'gpt-transcribe': { perMin: 0.0045 },
  'gpt-4o-transcribe': { perMin: 0.006 },
  'gpt-4o-transcribe-diarize': { perMin: 0.006, diarize: true },
};
const GEMINI = { 'gemini-3.5-flash-lite': { in: 0.3, out: 2.5 } };

async function openai(model, file) {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(file)], { type: 'audio/mp4' }), 'audio.m4a');
  fd.append('model', model);
  fd.append('language', 'ko');
  if (OPENAI[model].diarize) { fd.append('response_format', 'diarized_json'); fd.append('chunking_strategy', 'auto'); }
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: fd,
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(j).slice(0, 300)}`);
  const text = j.segments ? j.segments.map((s) => `${s.speaker}: ${s.text}`).join('\n') : j.text;
  return { text, usage: j.usage, speakers: j.segments ? new Set(j.segments.map((s) => s.speaker)).size : undefined };
}

async function gemini(model, file) {
  const body = {
    contents: [{ role: 'user', parts: [
      { text: '이 오디오를 한국어로 전사하고, 화자를 구분해 "화자 1: ", "화자 2: " 형태로 라벨을 붙여 주세요. 발화 내용만 출력하고 요약하지 마세요.' },
      { inlineData: { mimeType: file.endsWith('.m4a') ? 'audio/mp4' : 'audio/aac', data: fs.readFileSync(file).toString('base64') } },
    ] }],
    generationConfig: { temperature: 0, maxOutputTokens: 65536 },
  };
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = await res.json();
    if (res.ok) {
      const u = j.usageMetadata;
      const out = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
      const usd = (u.promptTokenCount * GEMINI[model].in + out * GEMINI[model].out) / 1e6;
      const text = j.candidates[0].content.parts.map((p) => p.text || '').join('');
      return { text, usage: u, usd, speakers: new Set(text.match(/화자 \d+/g)).size };
    }
    if (attempt >= 4 || ![429, 500, 503].includes(res.status)) throw new Error(`${res.status} ${JSON.stringify(j).slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 20_000 * (attempt + 1)));
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  // 자체 점검: 같은 글은 0, 한 글자 다르면 1/길이
  console.assert(cer(norm('김PM: 안녕하세요.'), norm('화자 1: 안녕 하세요')) === 0, 'norm');
  console.assert(Math.abs(cer('가나다라', '가나다마') - 0.25) < 1e-9, 'cer');

  const ref = norm(fs.readFileSync(refPath, 'utf8'));
  const results = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')).filter((r) => !r.error) : [];
  for (const file of audios) {
    const min = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])) / 60;
    for (const model of [...Object.keys(OPENAI), ...Object.keys(GEMINI)]) {
      const audio = path.basename(file);
      if (results.some((r) => r.audio === audio && r.model === model && !r.error)) continue;
      const t0 = Date.now();
      try {
        const r = OPENAI[model] ? await openai(model, file) : await gemini(model, file);
        const usd = r.usd ?? OPENAI[model].perMin * min;
        const row = { audio, model, minutes: +min.toFixed(2), cer: +(cer(ref, norm(r.text)) * 100).toFixed(2),
          krwPerHour: Math.round((usd / min) * 60 * KRW), speakers: r.speakers, seconds: (Date.now() - t0) / 1000, usage: r.usage, text: r.text };
        results.push(row);
        console.log(audio, model, `CER ${row.cer}%`, `${row.krwPerHour}원/시간`, row.speakers ? `화자 ${row.speakers}` : '');
      } catch (e) {
        results.push({ audio, model, error: String(e.message || e) });
        console.log(audio, model, 'ERROR', String(e.message || e).slice(0, 200));
      }
      fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    }
  }
}
