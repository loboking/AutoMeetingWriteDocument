-- ============================================================
-- 학습 데이터 수집(동의한 사용자만). 설계: docs/mobile-app-design.md 5장.
-- ⚠️ 초안 — 개인정보처리방침 개정·법률 검토 전에는 적용하지 마세요.
-- 적용 시 Supabase 대시보드 > SQL Editor 에 붙여넣고 Run.
-- 원본 음성은 이 테이블들에 넣지 않는다(동의해도 수집 안 함).
-- ============================================================
create extension if not exists pgcrypto;

-- 동의·철회 이력. 추가만 한다(수정·삭제 정책 없음). 가장 최근 행이 현재 상태.
create table if not exists public.data_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  granted boolean not null,          -- true = 동의, false = 철회
  consent_version text not null,     -- 동의 문구 버전. 문구가 바뀌면 재동의.
  created_at timestamptz not null default now()
);
create index if not exists data_consents_user_idx on public.data_consents (user_id, created_at desc);

-- 현재 유효한 동의 버전(철회 상태면 null). RLS 정책에서 호출.
create or replace function public.active_training_consent(uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when granted then consent_version end
  from public.data_consents where user_id = uid
  order by created_at desc limit 1;
$$;

-- 회의당 입력 1건.
create table if not exists public.training_meetings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  meeting_client_id text not null,   -- meetings/meeting_notes.client_id
  transcript text not null,
  summary jsonb,
  meeting_info jsonb,                -- 제목·날짜·참석자 수 등
  consent_version text not null,
  deidentified_at timestamptz,       -- 이름 등 가림 처리 시점. null이면 학습 금지.
  created_at timestamptz not null default now(),
  unique (user_id, meeting_client_id)
);

-- 문서당 표본. 확정 시점(내보내기·공유·완료)에만 올린다.
create table if not exists public.training_doc_samples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  training_meeting_id uuid not null references public.training_meetings(id) on delete cascade,
  doc_type text not null,
  ai_text text not null,             -- 모델 원본. 그대로 정답으로 학습하지 않는다(약관).
  final_text text not null,          -- 사람이 확정한 최종본 = 학습 정답 후보
  edited boolean generated always as (ai_text is distinct from final_text) stored,
  rating smallint check (rating in (-1, 0, 1)),
  rating_reason text,
  model text,
  prompt_version text,
  trigger text not null check (trigger in ('export', 'share', 'complete', 'rating')),
  consent_version text not null,
  deidentified_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists training_doc_samples_meeting_idx on public.training_doc_samples (training_meeting_id);

-- AI 수정 요청당 표본. 사용자가 적용 또는 닫기를 누른 시점에 올린다.
create table if not exists public.training_edit_samples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  training_meeting_id uuid references public.training_meetings(id) on delete cascade,
  doc_type text not null,
  instruction text not null,         -- 사용자 요청 문장
  mode text not null check (mode in ('patch', 'rewrite', 'research')),
  doc_before text not null,
  ai_after text not null,            -- AI 수정안을 적용한 문서. 그대로 정답으로 학습하지 않는다(약관).
  accepted boolean not null,         -- 적용을 눌렀는지. false = 사용자가 거절한 수정안
  model text,
  prompt_version text,
  consent_version text not null,
  deidentified_at timestamptz,
  created_at timestamptz not null default now()
);

-- ============================================================
-- RLS: 동의가 유효하고 기록한 버전과 일치할 때만 쓰기. 본인 것만 조회·삭제. 수정 없음.
-- 학습·분석용 전체 조회는 service_role(서버)만.
-- ============================================================
alter table public.data_consents enable row level security;
alter table public.data_consents force row level security;
alter table public.training_meetings enable row level security;
alter table public.training_meetings force row level security;
alter table public.training_doc_samples enable row level security;
alter table public.training_doc_samples force row level security;
alter table public.training_edit_samples enable row level security;
alter table public.training_edit_samples force row level security;

drop policy if exists data_consents_select_own on public.data_consents;
create policy data_consents_select_own on public.data_consents
  for select using (auth.uid() = user_id);
drop policy if exists data_consents_insert_own on public.data_consents;
create policy data_consents_insert_own on public.data_consents
  for insert with check (auth.uid() = user_id);

drop policy if exists training_meetings_select_own on public.training_meetings;
create policy training_meetings_select_own on public.training_meetings
  for select using (auth.uid() = user_id);
drop policy if exists training_meetings_insert_consented on public.training_meetings;
create policy training_meetings_insert_consented on public.training_meetings
  for insert with check (
    auth.uid() = user_id
    and consent_version = public.active_training_consent(auth.uid())
    and deidentified_at is null
  );
drop policy if exists training_meetings_delete_own on public.training_meetings;
create policy training_meetings_delete_own on public.training_meetings
  for delete using (auth.uid() = user_id);

drop policy if exists training_doc_samples_select_own on public.training_doc_samples;
create policy training_doc_samples_select_own on public.training_doc_samples
  for select using (auth.uid() = user_id);
drop policy if exists training_doc_samples_insert_consented on public.training_doc_samples;
create policy training_doc_samples_insert_consented on public.training_doc_samples
  for insert with check (
    auth.uid() = user_id
    and consent_version = public.active_training_consent(auth.uid())
    and deidentified_at is null
    and exists (select 1 from public.training_meetings m
                where m.id = training_meeting_id and m.user_id = auth.uid())
  );
drop policy if exists training_doc_samples_delete_own on public.training_doc_samples;
create policy training_doc_samples_delete_own on public.training_doc_samples
  for delete using (auth.uid() = user_id);

drop policy if exists training_edit_samples_select_own on public.training_edit_samples;
create policy training_edit_samples_select_own on public.training_edit_samples
  for select using (auth.uid() = user_id);
drop policy if exists training_edit_samples_insert_consented on public.training_edit_samples;
create policy training_edit_samples_insert_consented on public.training_edit_samples
  for insert with check (
    auth.uid() = user_id
    and consent_version = public.active_training_consent(auth.uid())
    and deidentified_at is null
    and (training_meeting_id is null or exists (select 1 from public.training_meetings m
         where m.id = training_meeting_id and m.user_id = auth.uid()))
  );
drop policy if exists training_edit_samples_delete_own on public.training_edit_samples;
create policy training_edit_samples_delete_own on public.training_edit_samples
  for delete using (auth.uid() = user_id);

-- 철회하면 그 사용자의 수집 데이터를 모두 삭제(문서 표본은 cascade, 수정 표본은 회의 없이도 있을 수 있어 직접 삭제).
create or replace function public.purge_training_on_revoke()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.granted then
    delete from public.training_edit_samples where user_id = new.user_id;
    delete from public.training_meetings where user_id = new.user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists data_consents_purge_on_revoke on public.data_consents;
create trigger data_consents_purge_on_revoke
  after insert on public.data_consents
  for each row execute function public.purge_training_on_revoke();

-- ============================================================
-- 검증(적용 후 SQL Editor, 로그인 사용자 컨텍스트):
--   동의 전 training_meetings insert → RLS 거부
--   data_consents(granted=true,'v1') 후 insert(consent_version='v1') → 성공
--   data_consents(granted=false,'v1') 후 → training_meetings·samples 0건
-- ============================================================
