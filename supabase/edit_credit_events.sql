-- ============================================================
-- edit_credit_events: AI 수정 크레딧 차감 기록(1요청 1행). 월 합계로 플랜 한도(plans.ts monthlyEditCredits)와 비교.
-- 차감: 부분 수정 0.5, 대화 0.2, 전체 다시 쓰기 1, 연관 문서 전파 0.1. 쓰기는 서버(service_role)만.
-- Supabase 대시보드 > SQL Editor 에 붙여넣고 Run.
-- ============================================================
create extension if not exists pgcrypto;

create table if not exists public.edit_credit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  period text not null, -- KST YYYY-MM
  op text not null check (op in ('edit', 'sweep')),
  cost numeric(6, 2) not null check (cost > 0),
  created_at timestamptz not null default now()
);

create index if not exists edit_credit_events_user_period_idx on public.edit_credit_events (user_id, period);

alter table public.edit_credit_events enable row level security;
alter table public.edit_credit_events force row level security;

drop policy if exists edit_credit_events_select_own on public.edit_credit_events;
create policy edit_credit_events_select_own on public.edit_credit_events
  for select to authenticated using (user_id = auth.uid());
