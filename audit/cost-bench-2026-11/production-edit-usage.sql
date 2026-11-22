-- 운영 DB에서 실제 사용자의 생성·수정 사용량을 본다. 읽기 전용 조회만 한다.
-- Supabase 대시보드 > SQL Editor 에 붙여넣고 Run. 결과 표를 그대로 공유하면 요금제에 반영한다.

-- 1) 작업 종류별 호출 수와 1회 평균 토큰 (최근 90일)
select op, provider, model,
       count(*) as calls,
       round(avg(input_tokens)) as avg_input,
       round(avg(coalesce(cached_input_tokens, 0))) as avg_cached_input,
       round(avg(output_tokens)) as avg_output,
       percentile_cont(0.9) within group (order by output_tokens) as p90_output
from public.token_usage
where created_at > now() - interval '90 days'
group by op, provider, model
order by calls desc;

-- 2) 사용자 1명이 한 달에 하는 생성·수정 횟수 (평균, 상위 10%)
with per_user as (
  select user_id, period,
         count(*) filter (where op = 'doc-generate') as generates,
         count(*) filter (where op in ('edit-patch', 'edit-rewrite', 'research')) as edits,
         count(*) filter (where op = 'chat') as chats
  from public.token_usage
  where created_at > now() - interval '90 days'
  group by user_id, period
)
select period,
       count(*) as active_users,
       round(avg(generates), 1) as avg_generates,
       round(avg(edits), 1) as avg_edits,
       round(avg(chats), 1) as avg_chats,
       percentile_cont(0.9) within group (order by edits) as p90_edits
from per_user
group by period
order by period desc;

-- 3) 문서 종류별 수정 비율 (생성 1회당 수정 몇 회)
select doc_type,
       count(*) filter (where op = 'doc-generate') as generates,
       count(*) filter (where op in ('edit-patch', 'edit-rewrite', 'research')) as edits,
       round(count(*) filter (where op in ('edit-patch', 'edit-rewrite', 'research'))::numeric
             / nullif(count(*) filter (where op = 'doc-generate'), 0), 2) as edits_per_generate
from public.token_usage
where created_at > now() - interval '90 days' and doc_type is not null
group by doc_type
order by edits desc;
