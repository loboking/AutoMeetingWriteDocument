// 사용량 미터링: 한도는 "월 녹음 시간"(stt_usage), 프로젝트 건수(usage_events)는 기록만. 서버 전용(supabaseAdmin 사용).
// 결제 전 단계라 ENFORCE_LIMIT=false(기록만)가 기본. 결제 붙으면 true로 켠다.
//
// TODO(migration): 도이 Project 타입 확정 후 Meeting→Project(single) 1:1 마이그레이션 구현.
//   2단계 플래그: mad:projects-migrated:${userId}
//   - false면 기존 meeting_id → project_id 매핑 룩업 후 projectId 보정
//   - true면 그대로 projectId 사용
//   마이그레이션 대상: usage_events 기존 row의 meeting_id 값 → project_id로 이미 ALTER RENAME 완료됨.
//   클라에서 projectId를 보내지 않는 레거시 호출 보정 필요.
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getPlanLimit, GRANTED_LIMIT, PLANS } from '@/lib/plans';
import { getUserPlan, isGranted } from '@/lib/subscriptionStore';

// 차단 스위치: 결제 붙는 순간 'true'로. 기본 꺼둠(지금은 숫자만 쌓음).
export const ENFORCE_LIMIT = process.env.ENFORCE_LIMIT === 'true';

// KST(Asia/Seoul) 기준 'YYYY-MM'. period 경계를 서버 단일 기준으로 고정.
export function getCurrentPeriod(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000); // UTC+9
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`;
}

// 이 프로젝트가 이미 차감됐는지(= 진행 중 프로젝트의 나머지 문서인지). unique(user_id, project_id) 기준.
export async function isProjectCounted(userId: string, projectId: string): Promise<boolean> {
  if (!supabaseAdmin) return false;
  const { data, error } = await supabaseAdmin
    .from('usage_events')
    .select('id')
    .eq('user_id', userId)
    .eq('project_id', projectId)
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error('[usageMetering] isProjectCounted error:', error.message);
    return false;
  }
  return !!data;
}

// 이번 period의 녹음 사용량(분). stt_usage는 전사가 끝날 때 서버가 말소리 길이(초)를 남긴다.
export async function sttMinutesThisPeriod(userId: string, period: string): Promise<number> {
  if (!supabaseAdmin) return 0;
  const { data, error } = await supabaseAdmin.from('stt_usage').select('seconds').eq('user_id', userId).eq('period', period);
  if (error) {
    console.error('[usageMetering] sttMinutesThisPeriod error:', error.message);
    return 0;
  }
  return (data ?? []).reduce((s, r) => s + Number(r.seconds), 0) / 60;
}

// 전사 1건의 말소리 길이 기록. best-effort — 실패해도 전사 응답은 막지 않음.
export async function recordSttSeconds(userId: string, seconds: number, source: string): Promise<void> {
  if (!supabaseAdmin || !(seconds > 0)) return;
  const { error } = await supabaseAdmin
    .from('stt_usage')
    .insert({ user_id: userId, period: getCurrentPeriod(), seconds: Math.min(seconds, 86400), source });
  if (error) console.error('[usageMetering] recordSttSeconds error:', error.message);
}

// 월 녹음 한도(분). 유저의 구독 플랜(subscriptions)을 읽어 plans.ts의 한도 반환. 구독 없으면 free.
// 관리자 "제공(grant)" 계정은 사실상 무제한(GRANTED_LIMIT).
export async function getMonthlyLimit(userId: string): Promise<number> {
  if (await isGranted(userId)) return GRANTED_LIMIT;
  const plan = await getUserPlan(userId);
  return getPlanLimit(plan);
}

// 첫 문서 생성 성공 시 1건 기록(멱등). best-effort — 실패해도 문서 응답은 막지 않음.
export async function recordUsage(
  userId: string,
  projectId: string,
  period: string,
  docType: string
): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin
    .from('usage_events')
    .upsert(
      { user_id: userId, project_id: projectId, period, doc_type: docType },
      { onConflict: 'user_id,project_id', ignoreDuplicates: true }
    );
  if (error) {
    console.error('[usageMetering] recordUsage error:', error.message);
  }
}

// ── AI 수정 크레딧 (edit_credit_events) ──
// 응답 내용으로 차감량을 정한다. 오류 안내(provider 없음)·바꿀 곳 없음은 0.
export function editCost(r: { mode?: string; content?: unknown; rewritten?: boolean; provider?: string } | null, sweepOnly: boolean): number {
  if (!r) return 0;
  const edited = r.mode === 'edit' && typeof r.content === 'string';
  if (sweepOnly) return edited ? 0.1 : 0;
  if (edited) return r.rewritten ? 1 : 0.5;
  return r.mode === 'chat' && r.provider ? 0.2 : 0;
}

export async function getEditCreditLimit(userId: string): Promise<number> {
  if (await isGranted(userId)) return GRANTED_LIMIT;
  const plan = await getUserPlan(userId);
  return PLANS[plan].monthlyEditCredits;
}

// ponytail: 매 요청 합계 조회. 월 수백 건 규모라 충분, 커지면 period별 합계 컬럼으로.
export async function editCreditsUsed(userId: string, period: string): Promise<number> {
  if (!supabaseAdmin) return 0;
  const { data, error } = await supabaseAdmin.from('edit_credit_events').select('cost').eq('user_id', userId).eq('period', period);
  if (error) {
    console.error('[usageMetering] editCreditsUsed error:', error.message);
    return 0;
  }
  return (data ?? []).reduce((s, r) => s + Number(r.cost), 0);
}

export async function recordEditCredit(userId: string, period: string, op: 'edit' | 'sweep', cost: number): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.from('edit_credit_events').insert({ user_id: userId, period, op, cost });
  if (error) console.error('[usageMetering] recordEditCredit error:', error.message);
}
