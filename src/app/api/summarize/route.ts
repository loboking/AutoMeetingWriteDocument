import { NextRequest, NextResponse } from 'next/server';
import { validateTranscript } from '@/lib/inputPolicy';
import { requireUser } from '@/lib/apiAuth';
import type { MeetingSummary } from '@/types';
import { llmComplete, type LLMResult } from '@/lib/llm';
import { recordTokenUsage } from '@/lib/tokenUsage';
import { needsChunking, splitTranscript, mergeSummaries } from './chunkSummarize';

export const runtime = 'nodejs';
// Vercel 함수 상한 (요약은 단일 호출이라 180초로 충분, generate-doc은 300초)
export const maxDuration = 300;

// 코딩 플랜 GLM API를 통한 요약 생성
async function summarizeWithGPT(text: string, context?: string, onTokens?: (r: LLMResult) => void): Promise<MeetingSummary> {
  const prompt = `당신은 회의록 전문가입니다. 다음 회의 내용을 **상세하게 분석**하여 구조화된 요약을 제공해주세요.

## 회의 녹취록 (전체)
\`\`\`
${text}
\`\`\`

${context ? `## 추가 맥락\n${context}` : ''}

## 분석 요구사항

1. **개요 (overview)**: 회의 전체 맥락을 포함한 3-4문장 요약
2. **핵심 사항 (keyPoints)**: 원문에 실제로 있는 핵심 사항, 구체적 내용 포함
3. **의사결정 (decisions)**: 최종 결정된 사항들, 결정 이유 포함
4. **Action Items**: 회의에서 실제로 합의한 작업만 포함. 담당자·우선순위·기한이 명시되지 않았으면 해당 필드를 생략하고 추정하지 마세요.
5. 제안·검토 중인 정책을 최종 결정으로 바꾸지 마세요. 최소 개수를 맞추기 위해 결정이나 작업을 추가하지 마세요. 해당 항목이 없으면 빈 배열을 반환하세요.

## 출력 형식 (JSON)
{
  "overview": "회의 전체 맥락과 배경을 포함한 상세 요약 (3-4문장)",
  "keyPoints": [
    "구체적인 핵심 논의 사항 1 (배경, 내용 포함)",
    "구체적인 핵심 논의 사항 2",
    "원문에 있는 사항만 작성"
  ],
  "decisions": [
    "의사결정 1 (결정 이유 포함)",
    "의사결정 2",
    "원문에서 확정한 결정만 작성"
  ],
  "actionItems": [
    {
      "task": "구체적인 작업 내용",
      "assignee": "담당자 이름",
      "priority": "high|medium|low",
      "deadline": "구체적인 기한 (예: '목요일까지', '4월 15일')"
    }
  ]
}

분석하여 JSON만 반환해주세요.`;

  try {
    const llmRes = await llmComplete({
      prompt,
      maxTokens: 8192,
      timeoutMs: 180000,
    });
    onTokens?.(llmRes); // 요약 콜 토큰 실측 기록
    const { text: rawText, provider, model } = llmRes;
    console.log('[API] 요약 응답 수신:', { provider, model, hasContent: !!rawText });

    const content = rawText || '{}';

    // 실제 응답 내용 로그 출력 (디버깅용)
    console.log('[API] 응답 content 미리보기:', content.substring(0, 200));

    // JSON 파싱: 제어 문자 제거 후 JSON 부분 추출
    // 제어 문자(개행, 탭 등)를 일반 공백으로 변환하여 JSON 파싱 오류 방지
    const cleanedContent = content.replace(/[\x00-\x1F\x7F]/g, ' ');

    const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]);
      } catch {
        console.error('JSON 파싱 실패, 정제된 내용:', jsonMatch[0].substring(0, 200));
        // 파싱 실패 시 마크다운 코드 블록 제거 시도
        const withoutCodeBlock = jsonMatch[0].replace(/```json\n?|\n?```/g, '').trim();
        return JSON.parse(withoutCodeBlock);
      }
    }

    // 코드 블록 안에 JSON이 있는 경우 처리
    const codeBlockMatch = cleanedContent.match(/```json\s*([\s\S]*?)\s*```/);
    if (codeBlockMatch) {
      try {
        return JSON.parse(codeBlockMatch[1]);
      } catch {
        console.error('코드블록 JSON 파싱 실패');
      }
    }

    return JSON.parse(cleanedContent);
  } catch (error) {
    console.error('[ERROR] 코딩 플랜 API 오류:', {
      message: error instanceof Error ? error.message : 'Unknown error',
      name: error instanceof Error ? error.name : 'Unknown',
      stack: error instanceof Error ? error.stack : undefined,
      // API 키 설정 확인
      hasZaiKey: !!process.env.ZAI_API_KEY,
      hasOpenAIKey: !!process.env.OPENAI_API_KEY,
      baseURL: process.env.ZAI_BASE_URL
    });

    // 설정 오류도 실제 실패로 돌려준다. 가짜 회의 내용을 성공으로 저장하지 않는다.
    throw error instanceof Error ? error : new Error('요약 생성 실패');
  }
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const auth = await requireUser(request);
    if (auth.response) return auth.response;

    const { text, context } = await request.json();

    console.log('[API] /api/summarize 호출됨', {
      textLength: text?.length || 0,
      hasContext: !!context,
      contextLength: context?.length || 0,
    });

    const validationError = validateTranscript(text);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    // 긴 회의록(>12K자)은 1회 호출에 통째 넣으면 출력 JSON이 8192 토큰에서 잘려
    // 파싱 실패 → 가짜 mock 반환(사용자 체감 "회의 짤림"). 분할 후 순차 요약(map-reduce).
    // 순차인 이유: GLM은 동시 heavy(8192+) 호출 시 500 실패(prdChunkGenerator 관측).
    const chunks = needsChunking(text) ? splitTranscript(text) : [text];
    console.log('[API] 요약 분할', { totalLen: text.length, chunks: chunks.length });

    const partialSummaries: MeetingSummary[] = [];
    for (const chunk of chunks) {
      partialSummaries.push(await summarizeWithGPT(chunk, context, (r) => void recordTokenUsage({ userId: auth.user.id, op: 'summarize', provider: r.provider, model: r.model, usage: r.usage })));
    }
    const summary = chunks.length > 1 ? mergeSummaries(partialSummaries) : partialSummaries[0]!;

    const duration = Date.now() - startTime;
    console.log(`[API] 요약 완료 - ${duration}ms (청크 ${chunks.length}개)`);
    console.log('[API] 최종 응답 overview:', summary?.overview?.substring(0, 100));

    // 캐시 방지 헤더 추가
    return NextResponse.json(
      { summary },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      }
    );
  } catch (error) {
    const duration = Date.now() - startTime;
    console.error('[API] Summarize API 오류:', {
      error: error instanceof Error ? error.message : 'Unknown',
      duration,
      stack: error instanceof Error ? error.stack : undefined
    });

    return NextResponse.json(
      { error: '요약 생성에 실패했습니다.' },
      { status: 500 }
    );
  }
}
