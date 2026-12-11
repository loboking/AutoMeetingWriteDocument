import { createClient } from '@supabase/supabase-js';
import type { Meeting, MeetingNote } from '@/types';

// Supabase DB 행 형태 (meetings 테이블 외 레거시 공유 테이블용 느슨한 shape).
// 본 모듈의 meetingToRow/rowToMeeting은 MeetingRow로 강타입. 아래 두 함수만 레거시.
type LegacyMeetingLike = Record<string, unknown>;

// Vercel 미리보기(Preview) 환경에는 Supabase 키가 없어 모듈 로드 시
// "supabaseUrl is required"로 빌드가 실패했다. 키가 없으면 자리표시자 값으로
// 클라이언트를 만들어 빌드는 통과시키고, 로그인/저장 요청만 실패하게 둔다.
// 운영(VERCEL_ENV=production)에서는 키 누락을 숨기지 않도록 그대로 에러를 낸다.
const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const envAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(envUrl && envAnonKey);

if (!isSupabaseConfigured) {
  if (process.env.VERCEL_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 가 설정되지 않았습니다.');
  }
  console.warn('[supabase] 키가 없어 자리표시자로 초기화합니다. 로그인/저장은 동작하지 않습니다.');
}

const supabaseUrl = envUrl || 'https://placeholder.supabase.co';
const supabaseAnonKey = envAnonKey || 'placeholder-anon-key';

// 브라우저 Auth: 세션을 localStorage에 저장하고 자동 갱신.
// detectSessionInUrl은 매직링크/소셜용인데 MVP는 비번 로그인이라 끔.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

// Meeting 타입을 Supabase 형식으로 변환 (레거시 공유 테이블용)
export function meetingToSupabase(meeting: LegacyMeetingLike) {
  return {
    title: meeting.title,
    content: { id: meeting.id, createdAt: meeting.createdAt },
    summary: meeting.summary,
    transcript: meeting.transcript,
    prd: meeting.prd,
    feature_list: meeting.featureList,
    screen_list: meeting.screenList,
    ia: meeting.ia,
    flowchart: meeting.flowchart,
    wireframe: meeting.wireframe,
    storyboard: meeting.storyboard,
    user_story: meeting.userStory,
    wbs: meeting.wbs,
    api_spec: meeting.apiSpec,
    test_plan: meeting.testPlan,
    test_case: meeting.testCase,
    database: meeting.database,
    deployment: meeting.deployment,
    tags: meeting.tags || [],
    is_public: true,
  };
}

// Supabase 데이터를 Meeting 형식으로 변환 (레거시 공유 테이블용)
export function supabaseToMeeting(doc: LegacyMeetingLike) {
  return {
    id: doc.id,
    title: doc.title,
    createdAt: doc.created_at,
    summary: doc.summary,
    transcript: doc.transcript,
    prd: doc.prd,
    featureList: doc.feature_list,
    screenList: doc.screen_list,
    ia: doc.ia,
    flowchart: doc.flowchart,
    wireframe: doc.wireframe,
    storyboard: doc.storyboard,
    userStory: doc.user_story,
    wbs: doc.wbs,
    apiSpec: doc.api_spec,
    testPlan: doc.test_plan,
    testCase: doc.test_case,
    database: doc.database,
    deployment: doc.deployment,
  };
}

// ── meetings 테이블(로그인 사용자별 비공개) 전용 변환 ──
// 본문 전체를 jsonb data 컬럼에 통째로 보관. user_id는 절대 포함하지 않음(DB default auth.uid()가 채움).
export interface MeetingRow {
  id: string;
  client_id: string;
  title: string;
  data: Meeting;
  created_at: string;
  updated_at: string;
}

export function meetingToRow(meeting: Meeting): { client_id: string; title: string; data: Meeting } {
  return {
    client_id: meeting.id, // 클라가 가진 회의 id를 멱등 흡수 키로 보존
    title: meeting.title || '',
    data: meeting,
  };
}

export function rowToMeeting(row: Pick<MeetingRow, 'client_id' | 'data' | 'updated_at'>): Meeting {
  return {
    ...row.data,
    id: row.data?.id ?? row.client_id,
    updatedAt: new Date(row.updated_at),
  };
}

// ── meeting_notes 테이블(로그인 사용자별 비공개) 전용 변환 ──
export interface MeetingNoteRow {
  id: string;
  client_id: string;
  title: string;
  data: MeetingNote;
  created_at: string;
  updated_at: string;
}

export function meetingNoteToRow(note: MeetingNote): { client_id: string; title: string; data: MeetingNote } {
  return {
    client_id: note.id,
    title: note.title || '',
    data: note,
  };
}

export function rowToMeetingNote(row: Pick<MeetingNoteRow, 'client_id' | 'data' | 'updated_at'>): MeetingNote {
  return {
    ...row.data,
    id: row.data?.id ?? row.client_id,
    updatedAt: new Date(row.updated_at),
  };
}
