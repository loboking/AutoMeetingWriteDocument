'use client';

import { useState, useEffect } from 'react';
import { saveAs } from 'file-saver';
import { Mic, Square, Pause, Play, FileUp, AlertCircle, FileText, X, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRecorder, type RecoverableSession } from '@/hooks/useRecorder';
import { useBeforeUnload } from '@/hooks/useBeforeUnload';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useRecordingBackgroundWarning } from '@/hooks/useRecordingBackgroundWarning';
import { useProgressSimulation } from '@/hooks/useProgressSimulation';
import { formatDuration } from '@/lib/timeUtils';
import { useMeetingStore } from '@/store/meetingStore';
import { useBrowserSTT } from '@/hooks/useBrowserSTT';
import { transcribeAudio } from '@/lib/transcribeAudio';
import { FileUploader } from './FileUploader';
import { TextInput } from './TextInput';
import { MAX_AUDIO_BYTES, validateTranscript } from '@/lib/inputPolicy';
import { Textarea } from '@/components/ui/textarea';
import type { TranscriptPayload } from './transcriptPayload';

interface VoiceRecorderProps {
  onBusyChange?: (busy: boolean) => void;
  // ② 회의록 모드: onResult 전달 시 Meeting store를 건드리지 않고 결과만 부모로 위로.
  // 미전달(① 기존 흐름) 시 updateCurrentMeeting + updateMeetingStep 기존 동작 100% 유지.
  onResult?: (payload: TranscriptPayload) => void;
}

function VoiceRecorder({ onResult, onBusyChange }: VoiceRecorderProps = {}) {
  const {
    isRecording,
    isPaused,
    duration,
    audioUrl,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    getAudioParts,
    getAudioBlob,
    continueRecording,
    captureInterrupted,
    reset,
    backupError,
    recordingError,
    backedUpSeconds,
    listRecoverableSessions,
    recoverSession,
    discardRecoverableSession,
  } = useRecorder();

  const { updateCurrentMeeting, updateMeetingStep } = useMeetingStore();
  const browserSTT = useBrowserSTT();
  const [isUploading, setIsUploading] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [pendingTranscript, setPendingTranscript] = useState<TranscriptPayload | null>(null);

  // 새로고침/크래시로 남겨진 미완성 녹음 — 컴포넌트 마운트 시 1회 확인.
  const [recoverable, setRecoverable] = useState<RecoverableSession[]>([]);
  useEffect(() => {
    listRecoverableSessions().then(setRecoverable);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRecoverSession = async (sessionId: string) => {
    const ok = await recoverSession(sessionId);
    if (ok) setRecoverable((prev) => prev.filter((s) => s.sessionId !== sessionId));
    if (!ok) setTranscribeError('복구에 실패했습니다. 이미 지워졌거나 손상된 백업일 수 있어요.');
  };

  const handleDiscardRecoverable = async (sessionId: string) => {
    if (await discardRecoverableSession(sessionId)) setRecoverable((prev) => prev.filter((s) => s.sessionId !== sessionId));
  };

  // 진행률 시뮬레이션 훅 사용
  const { progress: uploadProgress, startSimulation, stopSimulation, resetSimulation } = useProgressSimulation(300, 10, 90);

  // 페이지 이탈 방지 훅 사용
  const isUploadingOrRecording = isRecording || isPaused || isUploading || isStarting;
  useEffect(() => { onBusyChange?.(isUploadingOrRecording); }, [isUploadingOrRecording, onBusyChange]);
  useBeforeUnload(
    isUploadingOrRecording,
    isRecording || isPaused
      ? '녹음 중입니다. 페이지를 나가시면 녹음이 중단됩니다.'
      : '음성 변환 중입니다. 페이지를 나가시면 변환이 취소됩니다.'
  );

  // 녹음·변환 중 화면 자동 꺼짐 방지(모바일 백그라운드 동결 완화). 단, 화면 자동 꺼짐만 막고
  // 사용자가 직접 잠그거나 다른 앱으로 전환하는 것은 브라우저 한계상 못 막는다(아래 경고 배너로 보완).
  useWakeLock(isUploadingOrRecording);

  // 백그라운드 진입 감지 — 녹음 중(hidden) → 복귀(visible) 시 동적 경고 배너.
  // 정적 안내 박스(아래 L225-235)와 역할 다름: 동적 배너는 "실제로 백그라운드 다녀온 경우"만.
  const [bgWarning, dismissBgWarning] = useRecordingBackgroundWarning(isUploadingOrRecording);

  const handleStartRecording = async () => {
    setTranscribeError(null);
    setIsStarting(true);
    try { await startRecording(); }
    catch { setTranscribeError('마이크를 사용할 수 없어요. 브라우저의 마이크 권한을 허용하고 다시 시도하거나, 파일 업로드·텍스트 입력을 이용해 주세요.'); }
    finally { setIsStarting(false); }
  };

  const handleStopRecording = async () => {
    stopRecording();
    // 회의록 모드(② onResult 전달 시)는 Meeting store를 건드리지 않는다.
    if (!onResult) updateCurrentMeeting({ duration });
  };

  // 정지 후 원본을 기기에 저장 — 전사가 어떻게 되든 사용자 손에 파일이 남는 보험.
  // 파트가 여럿(이어서 녹음)이면 파트별 파일(각각 완전한 webm).
  const handleSaveAudio = () => {
    const parts = getAudioParts();
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const ext = (parts[0]?.type || 'audio/webm').includes('mp4') ? 'm4a' : 'webm';
    parts.forEach((p, i) => saveAs(p, `recording-${stamp}${parts.length > 1 ? `-part${i + 1}` : ''}.${ext}`));
  };

  const handleTranscribe = async () => {
    // 파트마다 별도 webm 헤더라 하나로 합쳐 보내면 STT가 첫 파트만 읽는다 → 파트별 전사 후 텍스트 결합.
    const parts = getAudioParts();
    if (parts.length === 0) return;
    if (parts.reduce((sum, p) => sum + p.size, 0) > MAX_AUDIO_BYTES) { setTranscribeError('녹음이 500MB를 넘습니다. 원본을 다운로드한 뒤 나누어 업로드해 주세요.'); return; }

    setIsUploading(true);
    setTranscribeError(null);
    resetSimulation();
    startSimulation();

    try {
      // 저장소 업로드 → 서명URL → 서버 Whisper(키 없으면 브라우저 STT 폴백). 임시 사본은 헬퍼가 정리.
      const deps = {
        browserTranscribe: (b: Blob, lang?: string) => browserSTT.transcribeBlob(b, lang),
        browserError: browserSTT.error,
      };
      const results = [];
      for (const part of parts) results.push(await transcribeAudio(part, 'ko', deps));
      const result = {
        text: results.map((r) => r.text).join('\n\n'),
        // 화자/타임스탬프 세그먼트는 파트 간 시간 오프셋을 모르므로 단일 파트일 때만 전달.
        segments: results.length === 1 ? results[0].segments : undefined,
        duration: results.reduce((sum, r) => sum + (r.duration || 0), 0) || undefined,
      };

      stopSimulation();
      // 요약 실패·새로고침에도 원본 복구가 가능하도록 백업은 유지한다.
      setPendingTranscript({ text: result.text, segments: result.segments, duration: result.duration || duration, audioUrl: audioUrl || undefined });

    } catch (error) {
      console.error('Transcribe error:', error);
      // 실패해도 오디오(청크/IndexedDB 백업)는 그대로 남겨둔다 — "다시 시도" 버튼으로 재전송 가능.
      // 예전엔 alert만 띄우고 끝이라, 사용자가 다음으로 누를 수 있는 게 "다시 녹음"(=원본 삭제)뿐이었음.
      setTranscribeError(error instanceof Error ? error.message : '음성 변환에 실패했습니다.');
      if (!onResult) updateMeetingStep('recording');
    } finally {
      stopSimulation();
      setIsUploading(false);
    }
  };

  const confirmTranscript = () => {
    if (!pendingTranscript || validateTranscript(pendingTranscript.text)) return;
    // 다음 화면에서도 재생할 수 있도록 전달용 URL의 수명을 녹음 훅과 분리한다.
    const blob = getAudioBlob();
    const payload = { ...pendingTranscript, audioUrl: blob ? URL.createObjectURL(blob) : pendingTranscript.audioUrl };
    if (onResult) onResult(payload);
    else {
      updateCurrentMeeting({ transcript: payload.text, transcriptSegments: payload.segments, duration: payload.duration, audioUrl: payload.audioUrl });
      updateMeetingStep('transcribing');
    }
  };


  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mic className="w-5 h-5" />
          음성 녹음
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="rounded-lg border p-4 text-sm space-y-2">
          <p><strong>1·2·3시간 회의:</strong> 시간 기준 자동 종료는 없지만, 전체 녹음·전사의 성공은 아직 검증 중입니다. 녹음은 500MB에 도달하면 종료합니다.</p>
          <p className="text-muted-foreground">원본은 약 1초 간격으로 이 브라우저에 임시 저장합니다. 저장 실패·화면 잠금·브라우저 종료 시 일부가 누락될 수 있습니다. 중요한 긴 회의는 별도 녹음 원본도 보관해 주세요.</p>
          <p className="text-muted-foreground">임시 원본은 변환 후에도 이 기기에 남으며 직접 삭제할 수 있습니다. 브라우저 데이터 삭제 시 사라집니다.</p>
        </div>
        {backupError && <p role="alert" className="text-sm text-destructive">{backupError}</p>}
        {recordingError && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{recordingError}</p>}
        {(isRecording || audioUrl) && <p className="text-xs text-muted-foreground">임시 저장 확인: {formatDuration(backedUpSeconds * 1000)} 지점까지 · 실제 음성 누락 여부는 재생으로 확인해 주세요.</p>}
        {transcribeError && !audioUrl && <p role="alert" className="text-sm text-destructive">{transcribeError}</p>}
        {/* 이전에 끊긴 녹음 복구 배너 — 새로고침/탭 닫힘/크래시로 전사 전에 유실된 녹음이
            IndexedDB에 남아있으면 여기서 되살릴 수 있다(2026-08 치명 버그 대응). */}
        {recoverable.length > 0 && (
          <div className="space-y-2">
            {recoverable.map((s) => (
              <div
                key={s.sessionId}
                className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/20 p-3 text-sm text-blue-800 dark:text-blue-300"
                role="alert"
              >
                <span className="flex-1">
                  이 기기에 보관된 녹음 원본이 있어요 ({new Date(s.startedAt).toLocaleString('ko-KR')} 시작). 복구 후 재생하거나 다운로드할 수 있습니다.
                </span>
                <div className="flex gap-2 flex-shrink-0">
                  <Button size="sm" disabled={isUploadingOrRecording || !!audioUrl} onClick={() => handleRecoverSession(s.sessionId)}>
                    복구
                  </Button>
                  <Button size="sm" variant="outline" disabled={isUploadingOrRecording} onClick={() => handleDiscardRecoverable(s.sessionId)}>
                    삭제
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 녹음 상태 표시 */}
        <div className="text-center space-y-4" role="status" aria-live="polite">
          <div className="text-6xl font-mono font-bold text-slate-800 dark:text-slate-200" aria-label={`녹음 시간 ${formatDuration(duration * 1000)}`}>
            {formatDuration(duration * 1000)}
          </div>

          <div className="flex justify-center gap-2">
            {isRecording && (
              <Badge variant="destructive" className="animate-pulse">
                녹음 중
              </Badge>
            )}
            {isPaused && (
              <Badge variant="secondary">
                일시정지
              </Badge>
            )}
          </div>

          {/* 오디오 파형 시각화 */}
          {isRecording && (
            <div className="flex items-center justify-center gap-1 h-12">
              {Array.from({ length: 20 }).map((_, i) => (
                <div
                  key={i}
                  className="w-1 bg-blue-500 rounded-full animate-pulse"
                  style={{
                    height: `${Math.random() * 40 + 10}px`,
                    animationDelay: `${i * 0.05}s`,
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {/* 컨트롤 버튼 */}
        <div className="flex justify-center gap-4">
          {!isRecording ? (
            <Button
              onClick={() => { void handleStartRecording(); }}
              size="lg"
              className="w-32 h-32 rounded-full"
              disabled={!!audioUrl || isStarting}
              aria-label={audioUrl ? "녹음 완료됨" : "녹음 시작"}
              aria-pressed={false}
            >
              <Mic className="w-8 h-8" aria-hidden="true" />
            </Button>
          ) : (
            <>
              {isPaused ? (
                <Button
                  onClick={resumeRecording}
                  size="lg"
                  className="h-16 w-16 rounded-full"
                  variant="secondary"
                  aria-label="녹음 재개"
                  aria-pressed={false}
                >
                  <Play className="w-6 h-6" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  onClick={pauseRecording}
                  size="lg"
                  className="h-16 w-16 rounded-full"
                  variant="secondary"
                  aria-label="녹음 일시정지"
                  aria-pressed={true}
                >
                  <Pause className="w-6 h-6" aria-hidden="true" />
                </Button>
              )}

              <Button
                onClick={handleStopRecording}
                size="lg"
                className="h-16 w-16 rounded-full bg-red-500 hover:bg-red-600"
                aria-label="녹음 정지"
              >
                <Square className="w-6 h-6" aria-hidden="true" />
              </Button>
            </>
          )}
        </div>

        {/* 녹음/변환 중 백그라운드 경고 (화면 끄거나 앱 전환 시 중단 위험 — WakeLock으로도 못 막는 케이스) */}
        {(isRecording || isPaused || isUploading) && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm text-amber-800 dark:text-amber-300" role="status" aria-live="polite">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {isUploading
                ? '변환이 끝날 때까지 화면을 켜 두세요. 화면을 끄거나 다른 앱으로 전환하면 변환이 중단될 수 있어요.'
                : '녹음 중에는 화면을 끄거나 다른 앱으로 전환하지 마세요. 모바일에서는 녹음이 중단되거나 유실될 수 있어요.'}
            </span>
          </div>
        )}

        {/* 동적 백그라운드 경고 — 실제로 백그라운드 다녀온 경우만 표시(포그라운드 복귀 시점).
            위 정적 박스(항상 떠 있는 예방 안내)와 역할 다름. 수동 닫기(X) 또는 녹음 종료 시 자동 해제. */}
        {bgWarning && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm text-amber-800 dark:text-amber-300" role="alert" aria-live="assertive">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <span className="flex-1">
              지금 녹음 중 — 백그라운드로 나가 있었습니다. 녹음이 끊겼을 수 있어요. 바로 이 앱에 머물러 주세요.
            </span>
            <button
              type="button"
              onClick={dismissBgWarning}
              className="flex-shrink-0 text-amber-700 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-200"
              aria-label="경고 닫기"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* 녹음 완료 후 변환 진행 상태 */}
        {audioUrl && !isRecording && (
          <div className="space-y-4">
            <audio src={audioUrl} controls className="w-full" aria-label="녹음된 오디오 재생" />
            <a href={audioUrl} download={`회의-녹음.${getAudioBlob()?.type.includes('mp4') ? 'm4a' : 'webm'}`} className="inline-block text-sm underline underline-offset-4">녹음 원본 다운로드</a>

            {/* 변환 중인 경우 진행률 표시 */}
            {isUploading ? (
              <div className="space-y-3" role="status" aria-live="polite">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-600 dark:text-slate-400">
                    {browserSTT.isTranscribing ? '브라우저 음성 변환 중...' : '텍스트 변환 중...'}
                  </span>
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">
                    {Math.max(uploadProgress, browserSTT.progress)}%
                  </span>
                </div>
                <Progress value={Math.max(uploadProgress, browserSTT.progress)} className="h-3" aria-label={`변환 진행률 ${Math.max(uploadProgress, browserSTT.progress)}퍼센트`} />
                <p className="text-xs text-center text-slate-500">
                  {browserSTT.isTranscribing
                    ? '브라우저에서 무료 모델로 음성을 변환 중입니다. 최초 1회 모델 다운로드로 시간이 걸릴 수 있어요...'
                    : 'AI가 음성을 텍스트로 변환하고 있습니다. 진행률은 예상치입니다.'}
                </p>
              </div>
            ) : captureInterrupted ? (
              /* 마이크 끊김/녹음기 오류로 강제 중단 — 자동 전사를 보류하고 사용자가 고른다. */
              <div className="space-y-3">
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm text-amber-800 dark:text-amber-300" role="alert">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="flex-1">{captureInterrupted}</span>
                </div>
                <div className="flex gap-2">
                  <Button onClick={continueRecording} size="lg" className="flex-1">
                    이어서 녹음
                  </Button>
                  <Button onClick={handleTranscribe} variant="secondary" size="lg" className="flex-1">
                    지금까지 변환
                  </Button>
                  <Button onClick={handleSaveAudio} variant="outline" size="lg" title="녹음 파일 저장">
                    <Download className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ) : transcribeError ? (
              /* 전사 실패 — 오디오는 그대로 살아있음. 재시도/이어서 녹음/폐기 중 선택. */
              <div className="space-y-3">
                <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20 p-3 text-sm text-red-800 dark:text-red-300" role="alert">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="flex-1">{transcribeError}</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Button onClick={handleTranscribe} size="lg" className="flex-1">
                    다시 시도
                  </Button>
                  <Button
                    onClick={() => {
                      setTranscribeError(null);
                      setPendingTranscript(null);
                      reset();
                    }}
                    variant="outline"
                    size="lg"
                    className="flex-1"
                  >
                    버리고 다시 녹음
                  </Button>
                  <Button onClick={handleSaveAudio} variant="outline" size="lg" title="녹음 파일 저장">
                    <Download className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {pendingTranscript && <>
                  <p className="text-sm">전사 결과를 원본과 비교해 주세요. 긴 녹음의 마지막 발언까지 포함되어 있는지 확인한 뒤 진행합니다.</p>
                  <Textarea aria-label="녹음 전사 결과 확인" className="min-h-56" value={pendingTranscript.text} onChange={(event) => setPendingTranscript({ ...pendingTranscript, text: event.target.value, segments: [] })} />
                  <p className="text-xs text-muted-foreground">{pendingTranscript.text.trim().length.toLocaleString()} / 100,000자</p>
                  {validateTranscript(pendingTranscript.text) && <p role="alert" className="text-sm text-destructive">{validateTranscript(pendingTranscript.text)}</p>}
                  <Button onClick={confirmTranscript} disabled={!!validateTranscript(pendingTranscript.text)}>전사 내용을 확인하고 계속</Button>
                </>}
                <div className="flex flex-wrap gap-2">
                  {!pendingTranscript && <Button onClick={handleTranscribe}>텍스트로 변환</Button>}
                  <Button onClick={handleSaveAudio} variant="outline"><Download className="w-4 h-4 mr-1" aria-hidden="true" />녹음 파일 저장</Button>
                  <Button onClick={() => { setPendingTranscript(null); reset(); }} variant="outline">원본 삭제 후 다시 녹음</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface MeetingRecorderProps {
  initialInput?: 'voice' | 'file' | 'text';
  onBusyChange?: (busy: boolean) => void;
  // mode='note'(② 회의록 모드): 자식 입력 컴포넌트들이 Meeting store를 건드리지 않고
  //   전사 결과를 onTranscriptReady로 부모에게 위로 올려보낸다. 부모가 /api/summarize → createMeetingNote.
  // mode='meeting'(기본, ① 기획서 흐름): 기존 동작 100% 보존(updateCurrentMeeting + updateMeetingStep).
  mode?: 'meeting' | 'note';
  // mode='note'일 때만 의미. 전사 완료 페이로드.
  onTranscriptReady?: (payload: TranscriptPayload) => void;
}

export function MeetingRecorder({ mode = 'meeting', onTranscriptReady, initialInput = 'voice', onBusyChange }: MeetingRecorderProps = {}) {
  const [activeTab, setActiveTab] = useState<string>(initialInput);
  const [busy, setBusy] = useState(false);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  // 회의록 모드에서만 자식에게 onResult를 넘긴다. meeting 모드는 undefined → 자식 기존 동작.
  const onResult = mode === 'note' && onTranscriptReady
    ? (payload: TranscriptPayload) => onTranscriptReady({ ...payload, source: activeTab === 'voice' ? 'recording' : activeTab === 'file' ? 'file' : 'text' })
    : undefined;

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
      <TabsList className="grid w-full grid-cols-3 h-12 mb-5" role="tablist">
        <TabsTrigger value="voice" disabled={busy && activeTab !== 'voice'} className="gap-1.5 sm:gap-2" aria-label="음성 녹음 탭">
          <Mic className="w-4 h-4" aria-hidden="true" />
          <span className="truncate">음성 녹음</span>
        </TabsTrigger>
        <TabsTrigger value="file" disabled={busy && activeTab !== 'file'} className="gap-1.5 sm:gap-2" aria-label="파일 업로드 탭">
          <FileUp className="w-4 h-4" aria-hidden="true" />
          <span className="truncate">파일 업로드</span>
        </TabsTrigger>
        <TabsTrigger value="text" disabled={busy && activeTab !== 'text'} className="gap-1.5 sm:gap-2" aria-label="텍스트 입력 탭">
          <FileText className="w-4 h-4" aria-hidden="true" />
          <span className="truncate">텍스트 입력</span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="voice" keepMounted>
        <VoiceRecorder onResult={onResult} onBusyChange={setBusy} />
      </TabsContent>

      <TabsContent value="file" keepMounted>
        <FileUploader onResult={onResult} onBusyChange={setBusy} />
      </TabsContent>

      <TabsContent value="text" keepMounted>
        <TextInput onResult={onResult} />
      </TabsContent>
    </Tabs>
  );
}

export default MeetingRecorder;
