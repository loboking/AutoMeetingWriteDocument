// 전사 전 처리: 무음 구간을 잘라내고(지어내기 방지·비용 절감) 30분 mp3 조각으로 나눈다(긴 회의 출력 한도 회피).
// 실측(audit/cost-bench-2026-11): Gemini flash-lite는 무음에서 없는 대화를 지어내고, 1시간 ≈ 출력 1만 토큰이라 6시간 안팎에서 MAX_TOKENS.
// ffmpeg가 없으면 null → 호출부가 기존처럼 한 번에 보낸다.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

function ffmpegPath(): string | null {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('ffmpeg-static') as string;
  } catch {
    return null;
  }
}

const KBPS = 32;

export interface PreparedAudio {
  chunks: Buffer[];
  seconds: number; // 무음을 뺀 실제 말소리 길이(초, 32kbps CBR 기준 추정)
}

export async function prepareAudio(audio: ArrayBuffer, chunkSeconds = 1800): Promise<PreparedAudio | null> {
  const bin = ffmpegPath();
  if (!bin) return null;
  const dir = await mkdtemp(join(tmpdir(), 'stt-'));
  try {
    const input = join(dir, 'in');
    await writeFile(input, Buffer.from(audio));
    await run(bin, [
      '-hide_banner', '-loglevel', 'error', '-i', input,
      // 1.5초 넘는 무음을 0.5초만 남기고 잘라낸다. -45dB: 조용한 회의실 바닥 소음보다 낮게(작은 목소리는 남김).
      '-af', 'silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_duration=1.5:stop_threshold=-45dB:stop_silence=0.5',
      '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', `${KBPS}k`,
      '-f', 'segment', '-segment_time', String(chunkSeconds), join(dir, 'out_%04d.mp3'),
    ], { maxBuffer: 1 << 20 });
    const names = (await readdir(dir)).filter((n) => n.startsWith('out_')).sort();
    // 1초 미만 조각(무음만 남은 꼬리)은 버린다 — 보내면 모델이 내용을 지어낸다.
    const chunks = (await Promise.all(names.map((n) => readFile(join(dir, n))))).filter((b) => b.length > (KBPS * 1000) / 8);
    const seconds = chunks.reduce((s, b) => s + (b.length * 8) / (KBPS * 1000), 0);
    return { chunks, seconds };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// 동시 n개씩 처리하고 입력 순서대로 결과를 돌려준다.
export async function mapLimit<T, R>(items: T[], n: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    })
  );
  return out;
}
