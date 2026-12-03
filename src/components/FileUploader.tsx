'use client';

import { useState, useRef, useId, useEffect } from 'react';
import { Upload, FileAudio, FileText } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { useProgressSimulation } from '@/hooks/useProgressSimulation';
import { useMeetingStore } from '@/store/meetingStore';
import { useBrowserSTT } from '@/hooks/useBrowserSTT';
import { ingestFile, type IngestResult } from '@/lib/ingestFile';
import { FILE_ACCEPT_TYPES } from '@/lib/inputRouter';
import { validateTranscript } from '@/lib/inputPolicy';
import { Textarea } from '@/components/ui/textarea';
import type { TranscriptPayload } from './transcriptPayload';

interface FileUploaderProps {
  onBusyChange?: (busy: boolean) => void;
  // ② 회의록 모드: onResult 전달 시 Meeting store를 건드리지 않고 결과만 부모로 위로.
  // 미전달(① 기존 흐름) 시 updateCurrentMeeting + updateMeetingStep 기존 동작 100% 유지.
  onResult?: (payload: TranscriptPayload) => void;
}

export function FileUploader({ onResult, onBusyChange }: FileUploaderProps) {
  const { updateCurrentMeeting, updateMeetingStep } = useMeetingStore();
  const browserSTT = useBrowserSTT();
  const inputId = useId();
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pending, setPending] = useState<{ result: IngestResult; name: string } | null>(null);
  const [reviewText, setReviewText] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { onBusyChange?.(uploading); }, [uploading, onBusyChange]);

  // 진행률 시뮬레이션 훅 사용 (오디오용)
  const { progress, startSimulation, stopSimulation, resetSimulation } = useProgressSimulation(200, 10, 90);

  const acceptResult = (result: IngestResult) => {
    if (onResult) {
      onResult({ text: result.text, segments: result.segments, duration: result.duration, audioUrl: result.audioObjectUrl });
    } else {
      updateCurrentMeeting({ transcript: result.text, transcriptSegments: result.segments, duration: result.duration, audioUrl: result.audioObjectUrl });
      updateMeetingStep('transcribing');
    }
  };

// 클릭 선택·드래그앤드롭 공용 처리 경로
  const processFile = async (file: File) => {
    setError('');
    setPending(null);
    setReviewed(false);
    setUploading(true);
    resetSimulation();
    startSimulation();

    try {
      const result = await ingestFile(file, {
        browserTranscribe: (b, lang) => browserSTT.transcribeBlob(b, lang),
        browserError: browserSTT.error,
      });
      stopSimulation();

      setPending({ result, name: file.name });
      setReviewText(result.text);
    } catch (error) {
      console.error('File upload error:', error);
      setError(error instanceof Error ? error.message : '파일 처리에 실패했습니다. 다시 선택해 주세요.');
    } finally {
      setUploading(false);
      stopSimulation();
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Upload className="w-5 h-5" />
          파일 업로드
        </CardTitle>
        <CardDescription>
          음성 파일 또는 문서를 업로드하여 변환하세요
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {/* 지원 파일 형식 안내 */}
        <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
            <FileAudio className="w-8 h-8 text-blue-500 mb-2" />
            <h3 className="font-medium mb-1">음성 파일</h3>
            <p className="text-sm text-slate-500">MP3, WAV, M4A, WebM, OGG, FLAC, AAC</p>
            <p className="mt-2 text-xs text-muted-foreground">파일당 최대 500MB. 처리 가능한 길이는 형식·음질에 따라 다르며, 1~3시간 전체 전사는 아직 검증 중입니다.</p>
          </div>
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
            <FileText className="w-8 h-8 text-green-500 mb-2" />
            <h3 className="font-medium mb-1">문서 파일</h3>
            <p className="text-sm text-slate-500">TXT, MD, PDF, DOCX, XLSX</p>
            <p className="mt-2 text-xs text-muted-foreground">파일당 최대 4MB · 추출 본문 최대 100,000자</p>
          </div>
        </div>

        <details className="rounded-lg border p-4 text-sm">
          <summary className="cursor-pointer font-medium">파일별로 읽는 내용과 제외되는 내용</summary>
          <dl className="mt-3 space-y-3 text-muted-foreground">
            <div><dt className="font-medium text-foreground">TXT · MD</dt><dd>UTF-8 또는 BOM이 있는 UTF-16 본문. 링크와 이미지 속 내용은 읽지 않습니다.</dd></div>
            <div><dt className="font-medium text-foreground">PDF</dt><dd>페이지별 텍스트를 추출합니다. 스캔 OCR은 미지원이며 표·다단 편집의 순서가 달라질 수 있습니다.</dd></div>
            <div><dt className="font-medium text-foreground">Word · Excel</dt><dd>DOCX 본문·표의 글자, XLSX의 모든 시트에 저장된 셀 값을 읽습니다. 그림·차트·서식은 제외되며 수식은 다시 계산하지 않습니다.</dd></div>
            <div><dt className="font-medium text-foreground">현재 받지 않는 파일</dt><dd>PPT/PPTX, DOC, XLS, HWP, 이미지, ZIP. 텍스트 PDF 또는 지원 형식으로 변환한 뒤 추출 결과를 확인해 주세요.</dd></div>
          </dl>
        </details>

        {pending && (
          <section className="space-y-4 rounded-xl border p-4" aria-label="추출 내용 확인">
            <div>
              <h3 className="font-semibold">추출 내용을 먼저 확인해 주세요</h3>
              <p className="break-all text-sm text-muted-foreground">{pending.name} · {reviewText.trim().length.toLocaleString()} / 100,000자</p>
            </div>
            {pending.result.report ? (
              <>
                <details className="text-sm">
                  <summary className="cursor-pointer">검사한 {pending.result.report.format === 'pdf' ? '페이지' : pending.result.report.format === 'xlsx' ? '시트' : '본문'} {pending.result.report.units.length}개 · 텍스트가 있는 항목 {pending.result.report.units.filter((unit) => unit.characters > 0).length}개</summary>
                  <ul className="mt-2 max-h-40 overflow-auto space-y-1">
                    {pending.result.report.units.map((unit, index) => <li key={index}>{unit.label}: {unit.characters.toLocaleString()}자{!unit.characters && ' — 원본 확인 필요'}</li>)}
                  </ul>
                </details>
                {pending.result.report.warnings.length > 0 && <Alert><AlertDescription><ul className="list-disc space-y-2 pl-4">{pending.result.report.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></AlertDescription></Alert>}
              </>
            ) : <p className="text-sm text-muted-foreground">변환된 내용의 정확성과 누락 여부를 원본과 대조해 주세요.</p>}
            {pending.result.audioObjectUrl && <audio controls src={pending.result.audioObjectUrl} className="w-full" />}
            <Textarea aria-label="추출된 본문" value={reviewText} onChange={(event) => { setReviewText(event.target.value); setReviewed(false); }} className="min-h-56" />
            {validateTranscript(reviewText) && <p role="alert" className="text-sm text-destructive">{validateTranscript(reviewText)}</p>}
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} className="mt-1" />추출 본문과 누락 가능성이 있는 내용을 확인했습니다.</label>
            <Button disabled={!reviewed || !!validateTranscript(reviewText)} onClick={() => acceptResult({ ...pending.result, text: reviewText.trim(), ...(reviewText.trim() !== pending.result.text.trim() ? { segments: [] } : {}) })}>확인한 내용으로 계속</Button>
          </section>
        )}

        {/* 파일 업로드 영역 */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            // 컨테이너 내부 자식으로의 이동이면 무시 (깜빡임 방지)
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setIsDragging(false);
          }}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-xl p-6 sm:p-8 text-center transition-colors ${
            isDragging
              ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/20'
              : 'border-slate-300 dark:border-slate-700 hover:border-blue-500'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={FILE_ACCEPT_TYPES}
            onChange={handleFileSelect}
            disabled={uploading}
            className="hidden"
            id={inputId}
          />
          <label
            htmlFor={inputId}
            className="cursor-pointer flex flex-col items-center gap-3"
          >
            <Upload className="w-12 h-12 text-slate-400" />
            <div>
              <p className="font-medium">파일을 선택하거나 드래그하세요</p>
              <p className="text-sm text-slate-500 mt-1">
                음성 파일 또는 텍스트 문서
              </p>
            </div>
            <Button
              type="button"
              disabled={uploading}
              onClick={(e) => {
                e.preventDefault();
                fileInputRef.current?.click();
              }}
            >
              {uploading ? '처리 중...' : '파일 선택'}
            </Button>
          </label>
        </div>

        {/* 진행률 */}
        {uploading && (
          <div className="space-y-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600 dark:text-slate-400">
                {browserSTT.isTranscribing ? '브라우저 음성 변환 중...' : '파일 변환 중...'}
              </span>
              <span className="text-sm font-bold text-blue-600 dark:text-blue-400">
                {Math.max(progress, browserSTT.progress)}%
              </span>
            </div>
            <Progress value={Math.max(progress, browserSTT.progress)} className="h-3" />
            <p className="text-xs text-center text-slate-500">
              {browserSTT.isTranscribing
                ? '브라우저에서 무료 모델로 음성을 변환 중입니다. 최초 1회 모델 다운로드로 시간이 걸릴 수 있어요...'
                : '파일 내용을 읽고 있습니다. 표시된 진행률은 예상치입니다.'}
            </p>
          </div>
        )}

        <p className="text-xs leading-relaxed text-muted-foreground">파일을 읽은 뒤 본문을 확인하고 다음 단계로 진행합니다. 추출 성공이 원본의 모든 내용을 읽었다는 뜻은 아닙니다. 처리 중에는 이 화면을 열어 두세요.</p>
      </CardContent>
    </Card>
  );
}
