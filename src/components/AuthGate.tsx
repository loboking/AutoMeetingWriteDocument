'use client';

import { useState, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { useMeetingStore } from '@/store/meetingStore';
import { fetchMeetings, migrateLocalMeetings, mergeServer, upsertMeeting } from '@/lib/meetingsSync';
import {
  fetchMeetingNotes,
  migrateLocalMeetingNotes,
  mergeMeetingNotes,
  upsertMeetingNote,
} from '@/lib/notesSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowRight, Eye, EyeOff, Loader2, LogOut, LockKeyhole } from 'lucide-react';
import Link from 'next/link';
import { Brand } from '@/components/Brand';
import { MeetingPreview } from '@/components/MeetingPreview';
import styles from '@/styles/product.module.css';
import workspaceStyles from '@/styles/workspace.module.css';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const SYNC_DEBOUNCE_MS = 2500;

// 비로그인도 접근 가능한 공개 경로 (약관/개인정보/소개 랜딩)
const PUBLIC_PATHS = ['/terms', '/privacy', '/refund', '/about', '/pricing', '/today-fortune-test', '/moon-archivist-test'];

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [confirmLogout, setConfirmLogout] = useState(false);

  // 런타임 동기화 구독/디바운스 정리용 (Meeting용)
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const debounceTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // MeetingNote용 독립 구독/디바운스 (meetings와 별개 생명주기 — 독립 타이머/구독)
  const unsubscribeNotesRef = useRef<(() => void) | null>(null);
  const debounceNoteTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // onSignedIn 중복 실행 방지(같은 유저로 INITIAL_SESSION+SIGNED_IN 둘 다 올 수 있음)
  const syncedUserRef = useRef<string | null>(null);
  // 로그아웃/계정 전환 후 도착한 이전 조회가 화면을 덮어쓰지 않도록 한다.
  const syncEpochRef = useRef(0);
  const applyingInitialDataRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // 탭을 다시 볼 때(포커스) 서버 최신 데이터 자동 재조회.
  // 로그인 후엔 onSignedIn이 유저당 1회만 fetch → 맥처럼 탭 오래 켜두면 재수신이 안 됨.
  // 이걸 visibilitychange로 보완(다른 기기 변경이 탭 복귀 시 반영). 과호출 방지 위해 최소 간격 둠.
  useEffect(() => {
    if (!session) return;
    let last = 0;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - last < 10_000) return; // 10초 내 중복 방지
      last = now;
      void useMeetingStore.getState().syncFromServer().catch(() => {});
      // 회의록도 독립 재조회(다른 테이블/생명주기 — meetings 성공 여부와 무관).
      void useMeetingStore.getState().syncMeetingNotesFromServer().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [session]);

  // 세션 초기 로드 + 인증 상태 변화 구독
  useEffect(() => {
    let active = true;
    const meetingTimers = debounceTimers.current;
    const noteTimers = debounceNoteTimers.current;
    const cancelPendingSync = () => { syncEpochRef.current++; };

    // ★ 안전망: getSession이 느리거나 hang하면 무한 스피너에 갇힌다(타임아웃 부재).
    //   8초 내 응답 없으면 일단 비로그인으로 간주해 화면을 보여준다(로그인 폼).
    //   이후 getSession/onAuthStateChange가 도착하면 정상 반영됨.
    const failsafe = setTimeout(() => {
      if (active) setLoadingSession(false);
    }, 8000);

    supabase.auth.getSession()
      .then(({ data }) => {
        if (!active) return;
        setSession(data.session);
        setLoadingSession(false);
        clearTimeout(failsafe);
        if (data.session && syncedUserRef.current !== data.session.user.id) {
          syncedUserRef.current = data.session.user.id;
          void onSignedIn(data.session);
        }
      })
      .catch(() => {
        // 네트워크/인증서버 오류 → 스피너에 갇히지 않게 화면 표시
        if (active) {
          setLoadingSession(false);
          clearTimeout(failsafe);
        }
      });

    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);
      setLoadingSession(false);
      clearTimeout(failsafe);

      // INITIAL_SESSION(저장된 세션으로 페이지 진입 — 다른 기기/새로고침), TOKEN_REFRESHED(만료 임박
      // 복원)도 SIGNED_IN과 동일하게 서버 데이터를 fetch해야 한다. 안 그러면 새 기기는 빈 로컬만 보여
      // "다른 기기 작업이 안 보임". 중복 호출(여러 이벤트가 같은 유저로 도착)은 syncedUserRef로 차단.
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') && newSession) {
        if (syncedUserRef.current !== newSession.user.id) {
          syncedUserRef.current = newSession.user.id;
          void onSignedIn(newSession);
        }
      } else if (event === 'SIGNED_OUT') {
        syncedUserRef.current = null;
        onSignedOut();
      }
    });

    return () => {
      active = false;
      cancelPendingSync();
      syncedUserRef.current = null;
      clearTimeout(failsafe);
      sub.subscription.unsubscribe();
      unsubscribeRef.current?.();
      unsubscribeNotesRef.current?.();
      meetingTimers.forEach(clearTimeout);
      meetingTimers.clear();
      noteTimers.forEach(clearTimeout);
      noteTimers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 조회 중 입력도 저장하도록 구독부터 등록하고, 두 테이블은 독립적으로 조회한다.
  const onSignedIn = async (sess: Session) => {
    const epoch = ++syncEpochRef.current;
    const isCurrent = () => syncEpochRef.current === epoch;
    useMeetingStore.setState({ isSyncing: true, isSyncingNotes: true, syncError: null, notesSyncError: null });

    // Meeting 런타임 변경 → 디바운스 upsert 등록 (중복 등록 방지)
    if (unsubscribeRef.current) unsubscribeRef.current();
    let prev = useMeetingStore.getState().meetings;
    unsubscribeRef.current = useMeetingStore.subscribe((state) => {
      const next = state.meetings;
      if (next === prev) return;
      // 변경/추가된 회의만 디바운스 upsert
      const prevById = new Map(prev.map((m) => [m.id, m]));
      for (const m of next) {
        if (!applyingInitialDataRef.current && prevById.get(m.id) !== m) scheduleUpsert(m);
      }
      prev = next;
    });

    // MeetingNote 런타임 변경 → 디바운스 upsert 등록 (독립 구독 — meetings와 별개)
    if (unsubscribeNotesRef.current) unsubscribeNotesRef.current();
    let prevNotes = useMeetingStore.getState().meetingNotes;
    unsubscribeNotesRef.current = useMeetingStore.subscribe((state) => {
      const next = state.meetingNotes;
      if (next === prevNotes) return;
      const prevById = new Map(prevNotes.map((n) => [n.id, n]));
      for (const n of next) {
        if (!applyingInitialDataRef.current && prevById.get(n.id) !== n) scheduleUpsertNote(n);
      }
      prevNotes = next;
    });

    await Promise.allSettled([
      (async () => {
        try {
          const server = await fetchMeetings();
          if (!isCurrent()) return;
          await migrateLocalMeetings(sess.user.id, useMeetingStore.getState().meetings, server);
          if (!isCurrent()) return;
          const serverAfter = await fetchMeetings();
          if (!isCurrent()) return;
          // 조회를 기다리는 동안 편집한 내용까지 포함해 병합한다.
          const fresh = useMeetingStore.getState();
          applyingInitialDataRef.current = true;
          try {
            fresh.setMeetings(mergeServer(fresh.meetings, serverAfter, fresh.deletedIds));
          } finally {
            applyingInitialDataRef.current = false;
          }
        } catch (error) {
          if (isCurrent()) {
            syncedUserRef.current = null;
            useMeetingStore.setState({ syncError: '기획서 동기화에 실패했습니다. 연결을 확인한 뒤 다시 동기화해 주세요.' });
            console.error('[AuthGate] 기획서 동기화 실패:', error);
          }
        } finally {
          if (isCurrent()) useMeetingStore.setState({ isSyncing: false });
        }
      })(),
      (async () => {
        try {
          const server = await fetchMeetingNotes();
          if (!isCurrent()) return;
          await migrateLocalMeetingNotes(sess.user.id, useMeetingStore.getState().meetingNotes, server);
          if (!isCurrent()) return;
          const serverAfter = await fetchMeetingNotes();
          if (!isCurrent()) return;
          const fresh = useMeetingStore.getState();
          applyingInitialDataRef.current = true;
          try {
            fresh.setMeetingNotes(mergeMeetingNotes(fresh.meetingNotes, serverAfter, fresh.deletedNoteIds));
          } finally {
            applyingInitialDataRef.current = false;
          }
        } catch (error) {
          if (isCurrent()) {
            syncedUserRef.current = null;
            useMeetingStore.setState({ notesSyncError: '회의록 동기화에 실패했습니다. 연결을 확인한 뒤 다시 동기화해 주세요.' });
            console.error('[AuthGate] 회의록 동기화 실패:', error);
          }
        } finally {
          if (isCurrent()) useMeetingStore.setState({ isSyncingNotes: false });
        }
      })(),
    ]);
  };

  const scheduleUpsertNote = (note: { id: string }) => {
    const timers = debounceNoteTimers.current;
    const existing = timers.get(note.id);
    if (existing) clearTimeout(existing);
    timers.set(
      note.id,
      setTimeout(() => {
        timers.delete(note.id);
        const fresh = useMeetingStore.getState().meetingNotes.find((x) => x.id === note.id);
        if (fresh) void upsertMeetingNote(fresh);
      }, SYNC_DEBOUNCE_MS)
    );
  };

  const scheduleUpsert = (meeting: { id: string }) => {
    const timers = debounceTimers.current;
    const existing = timers.get(meeting.id);
    if (existing) clearTimeout(existing);
    timers.set(
      meeting.id,
      setTimeout(() => {
        timers.delete(meeting.id);
        const fresh = useMeetingStore.getState().meetings.find((x) => x.id === meeting.id);
        if (fresh) void upsertMeeting(fresh);
      }, SYNC_DEBOUNCE_MS)
    );
  };

  // SIGNED_OUT: 순서 보장 — 생성 취소 → 구독/타이머 정리 → persist 클리어 → 메모리 리셋
  const onSignedOut = () => {
    syncEpochRef.current++;
    const store = useMeetingStore.getState();
    store.cancelGeneration(); // in-flight 생성/좀비 차단 (먼저)

    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }
    debounceTimers.current.forEach((t) => clearTimeout(t));
    debounceTimers.current.clear();
    // MeetingNote 구독/타이머 정리 (독립 생명주기 — 별도 정리)
    if (unsubscribeNotesRef.current) {
      unsubscribeNotesRef.current();
      unsubscribeNotesRef.current = null;
    }
    debounceNoteTimers.current.forEach((t) => clearTimeout(t));
    debounceNoteTimers.current.clear();

    try {
      useMeetingStore.persist.clearStorage();
    } catch {
      /* persist 미초기화 시 무시 */
    }
    store.resetForSignOut();
  };

  // hydration mismatch 방지 + 세션 로딩 중 스플래시
  // 약관/개인정보는 비로그인도 접근 가능 (가입 전 동의 링크용)
  if (mounted && PUBLIC_PATHS.some((p) => pathname?.startsWith(p))) {
    return <>{children}</>;
  }

  if (!mounted || loadingSession) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-screen">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!session) {
    return <AuthForm />;
  }

  return (
    <>
      <div className={pathname === '/' ? workspaceStyles.accountDock : 'fixed top-4 right-4 z-40'}>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 bg-card/95 backdrop-blur"
          onClick={() => setConfirmLogout(true)}
          title={session.user.email || '로그아웃'}
        >
          <LogOut className="w-3.5 h-3.5" />
          로그아웃
        </Button>
      </div>
      <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>로그아웃할까요?</AlertDialogTitle>
            <AlertDialogDescription>{session.user.email} 계정에서 로그아웃합니다.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction onClick={() => supabase.auth.signOut()}>로그아웃</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {children}
    </>
  );
}

// 이메일 + 비밀번호 로그인/회원가입 폼
function AuthForm() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (mode === 'signup' && !agreed) {
      setError('이용약관과 개인정보처리방침에 동의해야 가입할 수 있습니다.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        // Confirm email이 켜져 있으면 session=null → 즉시 로그인 불가
        if (!data.session) {
          setNotice(
            '가입 요청을 받았어요. 받은 메일함에서 인증 메일을 확인한 뒤 로그인해 주세요.'
          );
          setMode('signin');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '오류가 발생했습니다.';
      setError(translateError(msg));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.authPage}>
      <header className={styles.nav}>
        <Link href="/about" aria-label="MeetingAutoDocs 소개"><Brand /></Link>
        <nav className={styles.navLinks} aria-label="서비스 안내">
          <Link href="/about">서비스 소개</Link>
          <Link href="/pricing">요금제</Link>
        </nav>
      </header>
      <main className={styles.authMain}>
        <section className={styles.authIntro} aria-labelledby="intro-title">
          <p className={styles.eyebrow}>LESS PAPERWORK, MORE POSSIBILITY</p>
          <h1 id="intro-title" className={styles.heroTitle}>대화에 집중하세요.<br /><em>정리는 맡겨두세요.</em></h1>
          <p className={styles.heroDescription}>놓치고 싶지 않은 생각부터, 다음 프로젝트의 시작까지.<br />회의의 모든 순간을 쓸모 있는 문서로 연결합니다.</p>
          <MeetingPreview />
        </section>
        <section className={styles.authForm} aria-labelledby="auth-title">
          <p className={styles.formEyebrow}>YOUR WORKSPACE</p>
          <h2 id="auth-title" className={styles.formTitle}>{mode === 'signin' ? '다시 만나 반가워요' : '첫 기록을 시작해 보세요'}</h2>
          <p className={styles.formDescription}>{mode === 'signin' ? '로그인하고, 오늘의 대화를 다음 계획으로 이어가세요.' : '나만의 워크스페이스에서 회의와 문서를 한곳에 모아보세요.'}</p>
          <form onSubmit={submit} aria-busy={loading}>
            <div className={styles.field}>
              <label htmlFor="auth-email">이메일</label>
              <Input id="auth-email" type="email" placeholder="name@company.com" value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} autoComplete="email" disabled={loading} aria-describedby={error ? 'auth-error' : undefined} required />
            </div>
            <div className={styles.field}>
              <label htmlFor="auth-password">비밀번호</label>
              <div className={styles.passwordField}><Input id="auth-password" type={showPassword ? 'text' : 'password'} placeholder="비밀번호를 입력하세요 (6자 이상)" value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} disabled={loading} aria-describedby={error ? 'auth-error' : undefined} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} minLength={6} required /><button type="button" aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 표시'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button></div>
            </div>
            {mode === 'signup' && (
              <label className="mb-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
                <span><a href="/terms" target="_blank" rel="noreferrer" className="text-primary underline">이용약관</a> 및 <a href="/privacy" target="_blank" rel="noreferrer" className="text-primary underline">개인정보처리방침</a>에 동의합니다. (회의 녹취록이 외부 AI 서비스로 전송됨에 동의)</span>
              </label>
            )}
            {error && <p id="auth-error" role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
            {notice && <p role="status" className="mb-3 text-sm text-amber-700">{notice}</p>}
            <Button type="submit" className={styles.submit} disabled={loading}>
              <span>{loading ? '잠시만 기다려 주세요' : mode === 'signin' ? '로그인' : '가입하기'}</span>
              {loading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="size-4" aria-hidden="true" />}
            </Button>
          </form>
          <button type="button" disabled={loading} className={styles.switchMode} onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setShowPassword(false); setError(''); setNotice(''); }}>
            {mode === 'signin' ? '아직 계정이 없으신가요?' : '이미 계정이 있으신가요?'}<strong>{mode === 'signin' ? '회원가입' : '로그인'}</strong>
          </button>
          <p className={styles.privacyNote}><LockKeyhole size={12} aria-hidden="true" /> 내 문서는 내 계정에서 안전하게 관리해요.</p>
        </section>
      </main>
      <footer className={styles.footer}>
        <span>© {new Date().getFullYear()} MeetingAutoDocs</span>
        <div className={styles.footerLinks}><Link href="/terms">이용약관</Link><Link href="/privacy">개인정보처리방침</Link></div>
      </footer>
    </div>
  );
}

function translateError(msg: string): string {
  if (/Invalid login credentials/i.test(msg)) return '이메일 또는 비밀번호가 올바르지 않습니다.';
  if (/already registered|already exists/i.test(msg)) return '이미 가입된 이메일입니다.';
  if (/Password should be at least/i.test(msg)) return '비밀번호는 6자 이상이어야 합니다.';
  if (/Email not confirmed/i.test(msg)) return '이메일 확인이 필요합니다. 받은 메일함의 인증 링크를 확인해 주세요.';
  return msg;
}
