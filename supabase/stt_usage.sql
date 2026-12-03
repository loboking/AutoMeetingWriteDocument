-- ============================================================
-- stt_usage (사용량: 월 녹음 시간). 요금제 한도 = 월 녹음 분(src/lib/plans.ts monthlyMinutes).
-- 전사가 끝날 때 서버가 "말소리 길이(무음 제외, 초)"를 한 줄 남긴다.
--   - Firebase 전사 함수(sttProxy): 사용자 토큰으로 insert(RLS: 본인 것만, 0 초과만).
--     사용자가 직접 넣어도 자기 사용량이 늘어날 뿐이고, 수정·삭제 정책이 없어 줄일 수 없다.
--   - Vercel /api/transcribe(예비 경로): service_role로 insert.
-- Supabase 대시보드 > SQL Editor 에 붙여넣고 Run 하세요.
-- ============================================================

create extension if not exists pgcrypto;

create table if not exists public.stt_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'), -- KST 기준 YYYY-MM
  seconds numeric not null check (seconds > 0 and seconds <= 86400),
  source text not null,
  created_at timestamptz not null default now()
);

create index if not exists stt_usage_user_period_idx on public.stt_usage (user_id, period);

alter table public.stt_usage enable row level security;

drop policy if exists "stt_usage select own" on public.stt_usage;
create policy "stt_usage select own" on public.stt_usage
  for select using (auth.uid() = user_id);

drop policy if exists "stt_usage insert own" on public.stt_usage;
create policy "stt_usage insert own" on public.stt_usage
  for insert with check (auth.uid() = user_id);
