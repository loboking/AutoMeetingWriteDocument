'use client';

import { useState, useEffect } from 'react';
import { Mic, Upload, FileText, Download, Plus, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { useMeetingStore } from '@/store/meetingStore';
import type { MeetingStep } from '@/types';
import type { TranscriptPayload } from '@/components/transcriptPayload';
import { WorkspaceShell, type WorkspaceView } from '@/components/layout/WorkspaceShell';
import { DocumentLibrary } from '@/components/DocumentLibrary';
import { ConfirmDeleteDialog } from '@/components/ConfirmDeleteDialog';
import styles from '@/styles/workspace.module.css';
import MeetingRecorder from '@/components/MeetingRecorder';
import TranscriptViewer from '@/components/TranscriptViewer';
import SummaryViewer from '@/components/SummaryViewer';
import PrdViewer from '@/components/PrdViewer';
import DocAssistant from '@/components/DocAssistant';
import { MeetingNotePanel } from '@/components/MeetingNotePanel';
import { DateFormat } from '@/components/DateFormat';

export default function Home() {
  const currentMeeting = useMeetingStore(s => s.currentMeeting);
  const currentStep = useMeetingStore(s => s.currentStep);
  const syncFromServer = useMeetingStore(s => s.syncFromServer);
  const isSyncing = useMeetingStore(s => s.isSyncing || s.isSyncingNotes);
  // 동기화 함수는 실패해도 throw하지 않고 오류를 저장소에 남긴다(기존 목록 보존).
  const syncError = useMeetingStore(s => s.syncError || s.notesSyncError);
  // composite Project 진입점(② 기획서 탭 하단). 합성 결과 기획서 세트 목록.
  // hotfix(도현): 합성 Project는 meetings[]에 평탄화 동기화돼 DB 영속됨.
  // selector에서 filter(새 배열 반환)하지 않고 meetings 통째로 받아 컴포넌트 본문에서 filter
  // (zustand 기본 selector가 Object.is 비교 — 인라인 filter는 무한 리렌더 위험).
  const meetings = useMeetingStore(s => s.meetings);
  const syncNotes = useMeetingStore(s => s.syncMeetingNotesFromServer);
  const { createMeeting, updateCurrentMeeting, updateMeetingStep, setCurrentMeeting, deleteMeeting } = useMeetingStore();
  // C안 어댑터 — composite Project를 currentMeeting으로 주입(PrdViewer 회귀 0).
  const openCompositeProject = useMeetingStore((s) => s.openCompositeProject);
  const [meetingTitle, setMeetingTitle] = useState('');
  const [mounted, setMounted] = useState(false);
  const [topTab, setTopTab] = useState<WorkspaceView>('notes');
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [projectBusy, setProjectBusy] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const handleTabChange = (value: string) => {
    if (currentMeeting && !projectBusy) {
      updateMeetingStep(value as MeetingStep);
    }
  };

  const handleTranscriptReady = (payload: TranscriptPayload) => {
    const title = meetingTitle.trim() || payload.text.trim().split('\n')[0].slice(0, 40) || '새 프로젝트';
    createMeeting(title);
    setMeetingTitle('');
    updateCurrentMeeting({ transcript: payload.text, transcriptSegments: payload.segments, duration: payload.duration, audioUrl: payload.audioUrl });
    updateMeetingStep('transcribing');
  };
  const handleSync = async () => {
    setSyncing(true);
    setSyncNotice('');
    // 두 목록은 별도 테이블이다. 한쪽 실패가 다른 쪽 조회를 막지 않게 한다.
    try { await Promise.allSettled([syncFromServer(), syncNotes()]); }
    catch { setSyncNotice('동기화하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.'); }
    finally { setSyncing(false); }
  };
  const [showNewMeetingConfirm, setShowNewMeetingConfirm] = useState(false);
  const [pendingCompositeId, setPendingCompositeId] = useState<string | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<string | null>(null);
  const requestNewProject = () => {
    if (projectBusy) { setSyncNotice('진행 중인 작업이 끝난 뒤 새 프로젝트를 시작할 수 있어요.'); setTopTab('meetings'); return; }
    if (currentMeeting) setShowNewMeetingConfirm(true);
    else setTopTab('meetings');
  };
  // 진행 화면 title 인라인 편집 — 도현 설계(Pencil 버튼 → input 토글 → updateCurrentMeeting).
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  // composite Project 보기 진입 래퍼 — currentMeeting이 진행 중(미완료)이면 다이얼로그로 확인,
  // 아니면(null/완료) 바로 openCompositeProject + ② 기획서 탭으로.
  const handleViewComposite = (projectId: string) => {
    if (projectBusy) { setSyncNotice('진행 중인 작업이 끝난 뒤 다른 프로젝트를 열 수 있어요.'); setTopTab('meetings'); return; }
    const inProgress = !!currentMeeting && currentStep !== 'done';
    if (inProgress) {
      setPendingCompositeId(projectId);
      return;
    }
    openCompositeProject(projectId);
    setTopTab('meetings');
  };

  // title 인라인 편집 시작 — 진행 화면 CardTitle 옆 Pencil 버튼이 호출.
  const startEditTitle = () => {
    if (!currentMeeting) return;
    setTitleDraft(currentMeeting.title);
    setEditingTitle(true);
  };
  const commitEditTitle = () => {
    const trimmed = titleDraft.trim();
    if (currentMeeting && trimmed && trimmed !== currentMeeting.title) {
      updateCurrentMeeting({ title: trimmed });
    }
    setEditingTitle(false);
  };
  const cancelEditTitle = () => {
    setEditingTitle(false);
  };

  const steps = [
    { id: 'recording', label: '회의 기록' },
    { id: 'transcribing', label: '전사 확인' },
    { id: 'summarizing', label: '내용 요약' },
    { id: 'done', label: '기획 문서' },
  ] as const;

  const isTabDisabled = (stepValue: string) => {
    if (!currentMeeting) return true;
    if (projectBusy && stepValue !== currentStep) return true;

    // 실제 데이터 존재 여부를 기준으로 판단 (단계 기반 + 데이터 기반)
    const hasRecording = !!currentMeeting.audioUrl;
    const hasTranscript = !!currentMeeting.transcript?.trim();
    const hasSummary = !!currentMeeting.summary;
    const hasDocuments = !!currentMeeting.prd || !!currentMeeting.userStory ||
                        !!currentMeeting.featureList || !!currentMeeting.screenList ||
                        !!currentMeeting.apiSpec || !!currentMeeting.wireframe ||
                        !!currentMeeting.storyboard || !!currentMeeting.testPlan ||
                        !!currentMeeting.testCase || !!currentMeeting.database ||
                        !!currentMeeting.wbs || !!currentMeeting.deployment ||
                        !!currentMeeting.flowchart || !!currentMeeting.ia;

    switch (stepValue) {
      case 'recording':
        return false; // 항상 활성화
      case 'transcribing':
        return !hasRecording && !hasTranscript && !hasSummary && !hasDocuments;
      case 'summarizing':
        return !hasSummary;
      case 'done':
        return !hasSummary && !hasDocuments;
      default:
        return true;
    }
  };

  // Hydration 방지 - 클라이언트 마운트 전까지 로딩 표시
  if (!mounted) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-600 dark:text-slate-400">로딩 중...</p>
        </div>
      </div>
    );
  }

  return (
    <WorkspaceShell view={topTab} onNavigate={setTopTab} syncing={syncing || isSyncing} onSync={() => { void handleSync(); }}>
      {syncError && <Alert variant="destructive" className="mb-5"><AlertDescription>{syncError}</AlertDescription></Alert>}
      {syncNotice && <Alert className="mb-5"><AlertDescription className="flex items-center justify-between gap-3"><span>{syncNotice}</span><Button variant="ghost" size="icon" aria-label="안내 닫기" onClick={() => setSyncNotice('')}><X size={16} /></Button></AlertDescription></Alert>}
      <div hidden={topTab !== 'notes'}><MeetingNotePanel onViewComposite={handleViewComposite} /></div>
      <div hidden={topTab !== 'library'}>
        <DocumentLibrary meetings={meetings} onOpen={(meeting) => {
          if (projectBusy) { setSyncNotice('진행 중인 작업이 끝난 뒤 다른 프로젝트를 열 수 있어요.'); setTopTab('meetings'); return; }
          if (meeting.isComposite) handleViewComposite(meeting.id);
          else { setCurrentMeeting(meeting); setTopTab('meetings'); }
        }} onDelete={(id) => { if (projectBusy && id === currentMeeting?.id) setSyncNotice('진행 중인 프로젝트는 작업을 마친 뒤 삭제할 수 있어요.'); else setDeleteCandidate(id); }} onCreate={requestNewProject} />
      </div>
      <div hidden={topTab !== 'meetings'}>
        <div className={styles.pageHeading}>
          <div><p className={styles.eyebrow}>CREATE & PLAN</p><h1>기획서 만들기</h1><p>회의 내용을 확인하고, 요약부터 기획 문서까지 이어서 완성하세요.</p></div>
          {currentMeeting && <Button variant="outline" onClick={requestNewProject} disabled={projectBusy}><Plus size={16} aria-hidden="true" /> 새 프로젝트</Button>}
        </div>
        {!currentMeeting ? (
          <div className={styles.projectIntro}>
            <Card className="mb-6 p-2 sm:p-4 ring-border">
              <CardHeader><CardTitle>어떤 프로젝트를 시작하나요?</CardTitle><CardDescription>제목을 정하고 아래에서 회의 내용을 입력하세요.</CardDescription></CardHeader>
              <CardContent>
                <label htmlFor="meeting-title" className="mb-2 block text-sm font-medium">프로젝트 제목 <span className="font-normal text-muted-foreground">(선택)</span></label>
                <Input id="meeting-title" placeholder="예: 고객 포털 리뉴얼" value={meetingTitle} onChange={e => setMeetingTitle(e.target.value)} className="h-12" />
              </CardContent>
            </Card>
            <MeetingRecorder mode="note" onTranscriptReady={handleTranscriptReady} onBusyChange={setProjectBusy} />
          </div>
        ) : (
          /* 회의 진행 화면 */
          <div className="space-y-6">
            {/* 현재 회의 정보 */}
            <Card className="shadow-sm border-slate-200 dark:border-slate-700">
              <CardHeader className="pb-3 sm:pb-4">
                <div className="flex items-start sm:items-center justify-between gap-2 sm:gap-3">
                  <div className="flex-1 min-w-0">
                    {editingTitle ? (
                      <div className="flex items-center gap-1.5">
                        <Input
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitEditTitle();
                            else if (e.key === 'Escape') cancelEditTitle();
                          }}
                          onBlur={commitEditTitle}
                          autoFocus
                          className="text-lg sm:text-xl md:text-2xl h-9 px-2 py-1 max-w-[60vw]"
                          aria-label="회의 제목 편집"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <CardTitle className="text-lg sm:text-xl md:text-2xl truncate pr-2">{currentMeeting.title}</CardTitle>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={startEditTitle}
                          className="h-7 w-7 p-0 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                          aria-label="회의 제목 편집"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                    <CardDescription className="mt-0.5 sm:mt-1 text-xs sm:text-sm">
                      <DateFormat date={currentMeeting.createdAt} />
                    </CardDescription>
                  </div>
                  <Badge variant={currentStep === 'done' ? 'default' : 'secondary'} className="shrink-0 text-xs">
                    {steps.find((s) => s.id === currentStep)?.label}
                  </Badge>
                </div>
              </CardHeader>
            </Card>

            {/* 단계별 컴포넌트 렌더링 */}
            <Tabs value={currentStep} onValueChange={handleTabChange} className="w-full">
              <TabsList className="grid w-full grid-cols-4 h-12 p-1 bg-muted">
                <TabsTrigger value="recording" disabled={isTabDisabled('recording')} className="gap-1 sm:gap-1.5 h-10 data-active:bg-white data-active:text-primary data-active:shadow-sm dark:data-active:bg-slate-700 dark:data-active:text-blue-400" aria-label="녹음 탭">
                  <Mic className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                  <span className="text-xs sm:text-sm">기록</span>
                </TabsTrigger>
                <TabsTrigger value="transcribing" disabled={isTabDisabled('transcribing')} className="gap-1 sm:gap-1.5 h-10 data-active:bg-white data-active:text-primary data-active:shadow-sm dark:data-active:bg-slate-700 dark:data-active:text-blue-400" aria-label="변환 탭">
                  <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                  <span className="text-xs sm:text-sm">전사</span>
                </TabsTrigger>
                <TabsTrigger value="summarizing" disabled={isTabDisabled('summarizing')} className="gap-1 sm:gap-1.5 h-10 data-active:bg-white data-active:text-primary data-active:shadow-sm dark:data-active:bg-slate-700 dark:data-active:text-blue-400" aria-label="요약 탭">
                  <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                  <span className="text-xs sm:text-sm">요약</span>
                </TabsTrigger>
                <TabsTrigger value="done" disabled={isTabDisabled('done')} className="gap-1 sm:gap-1.5 h-10 data-active:bg-white data-active:text-primary data-active:shadow-sm dark:data-active:bg-slate-700 dark:data-active:text-blue-400" aria-label="문서 탭">
                  <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                  <span className="text-xs sm:text-sm">문서</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="recording" className="mt-6">
                <MeetingRecorder onBusyChange={setProjectBusy} />
              </TabsContent>

              <TabsContent value="transcribing" className="mt-6">
                <TranscriptViewer key={currentMeeting.id} onBusyChange={setProjectBusy} />
              </TabsContent>

              <TabsContent value="summarizing" className="mt-6">
                <SummaryViewer key={currentMeeting.id} onBusyChange={setProjectBusy} />
              </TabsContent>

              <TabsContent value="done" className="mt-6">
                <PrdViewer key={currentMeeting?.id || 'default'} onBusyChange={setProjectBusy} />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </div>
      {topTab === 'meetings' && <DocAssistant />}
      <ConfirmDeleteDialog name={meetings.find(m => m.id === deleteCandidate)?.title ?? null} onCancel={() => setDeleteCandidate(null)} onConfirm={() => { if (deleteCandidate) deleteMeeting(deleteCandidate); setDeleteCandidate(null); }} />

      {/* 새 회의 확인 다이얼로그 */}
      {showNewMeetingConfirm && (
        <AlertDialog open={showNewMeetingConfirm} onOpenChange={setShowNewMeetingConfirm}>
          <AlertDialogContent role="alertdialog" aria-describedby="new-meeting-desc">
            <AlertDialogHeader>
              <AlertDialogTitle id="new-meeting-title">새 회의 시작</AlertDialogTitle>
              <AlertDialogDescription id="new-meeting-desc">
                현재 회의 내용은 자동 저장됩니다. 새 회의를 시작하시겠습니까?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setCurrentMeeting(null);
                  setTopTab('meetings');
                  setShowNewMeetingConfirm(false);
                }}
              >
                시작하기
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* composite Project 보기 진입 확인 다이얼로그 — ② 진행 중 단일회의 작업이 있을 때.
          openCompositeProject가 currentMeeting을 덮어쓰므로 화면에서 사라지지만,
          persist로 저장된 데이터는 유지됨(화면만 전환). */}
      <AlertDialog
        open={pendingCompositeId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCompositeId(null);
        }}
      >
        <AlertDialogContent role="alertdialog" aria-describedby="composite-view-desc">
          <AlertDialogHeader>
            <AlertDialogTitle>진행 중인 회의 작업이 있어요</AlertDialogTitle>
            <AlertDialogDescription id="composite-view-desc">
              지금 <span className="font-semibold">진행 중</span>인 회의 작업이 있어요.
              합성 결과를 보면 해당 작업 내용이 화면에서 사라집니다.
              <span className="text-slate-500"> 저장된 데이터는 유지됩니다.</span> 계속할까요?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingCompositeId) {
                  openCompositeProject(pendingCompositeId);
                  setTopTab('meetings');
                }
                setPendingCompositeId(null);
              }}
            >
              계속
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </WorkspaceShell>
  );
}
