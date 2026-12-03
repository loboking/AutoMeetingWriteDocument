'use client';

import { useState, useEffect } from 'react';
import { FileText, Loader2, Sparkles, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { useMeetingStore } from '@/store/meetingStore';
import { authedFetch, cachedGenerationFetch } from '@/lib/authFetch';

import { MAX_TEXT_CHARS, validateTranscript } from '@/lib/inputPolicy';

export function TranscriptViewer({ onBusyChange }: { onBusyChange?: (busy: boolean) => void } = {}) {
  const currentMeeting = useMeetingStore(s => s.currentMeeting);
  const { updateCurrentMeeting, updateMeetingStep } = useMeetingStore();
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [editedTranscript, setEditedTranscript] = useState(currentMeeting?.transcript || '');
  const [summarizeProgress, setSummarizeProgress] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const busy = isSummarizing || isRegenerating;
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);

  // 변환 재생성 (오디오 파일 필요)
  const handleRegenerateTranscript = async () => {
    const audioUrl = currentMeeting?.audioUrl;
    if (!audioUrl) {
      setErrorMessage('녹음 파일이 없어서 재변환할 수 없습니다.\n오디오 파일을 다시 녹음하거나 업로드해주세요.');
      return;
    }

    setErrorMessage('');
    setIsRegenerating(true);
    try {
      // 오디오 URL에서 Blob을 가져와서 File로 변환
      const response = await fetch(audioUrl);
      const blob = await response.blob();
      const audioFile = new File([blob], 'audio.webm', { type: 'audio/webm' });

      const formData = new FormData();
      formData.append('audioFile', audioFile);
      formData.append('language', 'ko');

      const res = await authedFetch('/api/transcribe', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) throw new Error('변환 실패');

      const { text } = await res.json();

      setEditedTranscript(text);
      updateCurrentMeeting({ transcript: text });
    } catch (error) {
      console.error('Transcribe regenerate error:', error);
      setErrorMessage('재변환에 실패했습니다.');
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleSummarize = async () => {
    if (!editedTranscript.trim()) return;

    const validationError = validateTranscript(editedTranscript);
    if (validationError) { setErrorMessage(validationError); return; }

    setErrorMessage('');
    setIsSummarizing(true);

    // 진행 상태 메시지
    setSummarizeProgress('회의 내용을 준비하고 있어요...');

    try {
      console.log('[Frontend] 요약 요청 시작', {
        textLength: editedTranscript.length,
        title: currentMeeting?.title,
      });

      // 사용자가 검토한 원문 그대로 요약한다. 자동 보정 응답의 길이 제한으로 뒤쪽이 빠지는 것을 막는다.
      const textForSummary = editedTranscript;

      setSummarizeProgress('중요한 논의와 결정 사항을 찾고 있어요...');

      const response = await cachedGenerationFetch('/api/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textForSummary,
          context: `${currentMeeting?.title} 회의`,
        }),
      });

      console.log('[Frontend] 요약 응답 수신', {
        status: response.status,
        ok: response.ok,
      });

      setSummarizeProgress('요약 결과 분석 중...');

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[Frontend] API 에러 응답:', errorText);
        throw new Error('요약 실패');
      }

      const { summary } = await response.json();

      setSummarizeProgress('저장 중...');
      updateCurrentMeeting({
        transcript: editedTranscript,
        summary,
      });

      updateMeetingStep('summarizing');
      setSummarizeProgress('');
    } catch (error) {
      console.error('Summarize error:', error);
      setErrorMessage('요약 생성에 실패했습니다. 다시 시도해주세요.');
      updateMeetingStep('transcribing');
      setSummarizeProgress('');
    } finally {
      setIsSummarizing(false);
    }
  };

  if (!currentMeeting?.transcript && !isSummarizing) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>변환 대기 중</CardTitle>
        </CardHeader>
        <CardContent className="text-center py-12 text-slate-500">
          녹음 완료 후 텍스트 변환이 필요합니다.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="relative space-y-4">
      {errorMessage && <Alert variant="destructive"><AlertDescription>{errorMessage}</AlertDescription></Alert>}
      {/* 요약 중 전체 화면 로딩 오버레이 */}
      {isSummarizing && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm rounded-lg">
          <div className="text-center">
            <Loader2 className="w-12 h-12 mx-auto mb-4 animate-spin text-blue-500" />
            <p className="text-lg font-medium">AI 요약 생성 중...</p>
            <p className="text-sm text-slate-500 mt-2">{summarizeProgress || '회의 내용을 분석하고 있습니다'}</p>
          </div>
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <FileText className="w-5 h-5" />
              변환된 텍스트
            </CardTitle>
          <Button
            onClick={handleRegenerateTranscript}
            disabled={busy || !currentMeeting?.audioUrl}
            variant="outline"
            size="sm"
            title={!currentMeeting?.audioUrl ? '음성 변환을 다시 실행하려면 원본 오디오가 필요합니다.' : undefined}
          >
            {isRegenerating ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                재변환 중...
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4 mr-2" />
                변환 재생성
              </>
            )}
          </Button>
        </div>
        {/* 새로고침 후 원본 오디오 소실: transcript는 있으나 재변환 불가 안내(파일 업로드 경로) */}
        {currentMeeting?.transcript && !currentMeeting?.audioUrl && (
          <p className="text-xs text-slate-500 mt-2">
            텍스트 내용을 직접 수정할 수 있어요. 원본 오디오가 있는 회의만 음성 변환을 다시 실행할 수 있습니다.
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <Textarea
          value={editedTranscript}
          onChange={(e) => { setEditedTranscript(e.target.value); updateCurrentMeeting({ transcript: e.target.value }); }}
          aria-label="회의 전사 내용"
          readOnly={isSummarizing || isRegenerating}
          placeholder="변환된 텍스트가 여기에 표시됩니다..."
          className="min-h-[280px] sm:min-h-[400px] text-base leading-relaxed"
        />

        <div className="flex justify-end gap-2">
          <span className={`text-sm self-center ${editedTranscript.length > MAX_TEXT_CHARS ? 'text-amber-500 font-medium' : 'text-slate-500'}`}>
            {editedTranscript.length.toLocaleString()}자
            {editedTranscript.length > MAX_TEXT_CHARS && ' (입력 한도 초과)'}
          </span>
          <Button
            onClick={handleSummarize}
            disabled={busy || !!validateTranscript(editedTranscript)}
            size="lg"
          >
            {isSummarizing ? (
              <>
                <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                요약 생성 중...
              </>
            ) : (
              <>
                <Sparkles className="w-5 h-5 mr-2" />
                AI 요약 생성
              </>
            )}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">최대 100,000자. 12,000자를 넘는 본문은 나누어 요약하며 처리 시간이 길어질 수 있습니다.</p>
        {editedTranscript.trim().length > MAX_TEXT_CHARS && <p role="alert" className="text-sm text-destructive">{validateTranscript(editedTranscript)}</p>}
      </CardContent>
    </Card>
    </div>
  );
}

export default TranscriptViewer;
