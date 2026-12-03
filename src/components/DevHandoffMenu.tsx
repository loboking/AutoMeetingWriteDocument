'use client';

// AI 개발 연계 메뉴: ① 문서를 AI 개발 도구용 묶음(zip)으로 내보내기 ② AI가 쓴 docs/CHANGES.md를 올려 문서에 반영.
// 반영 로직은 src/lib/devSync.ts(테스트·실측 완료), 여기는 화면만.
import { useRef, useState } from 'react';
import { Bot, Download, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useMeetingStore } from '@/store/meetingStore';
import { authedFetch } from '@/lib/authFetch';
import { DOCUMENTS, docTypeToField } from '@/lib/documentUtils';
import { downloadHandoffZip, parseChanges, type DevChange } from '@/lib/devHandoff';
import { applyDevChanges, type DevSyncReport } from '@/lib/devSync';
import type { DocType, Meeting } from '@/types';

const title = (t: DocType) => DOCUMENTS.find((d) => d.key === t)?.title ?? t;
const docOf = (m: Meeting | null, t: DocType) => ((m?.[docTypeToField(t) as keyof Meeting] as string | undefined) ?? '');

export default function DevHandoffMenu({ disabled }: { disabled?: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [changes, setChanges] = useState<DevChange[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [reports, setReports] = useState<DevSyncReport[] | null>(null);
  const [error, setError] = useState('');

  const exportZip = async () => {
    const m = useMeetingStore.getState().currentMeeting;
    if (!m) return;
    const docs = Object.fromEntries(DOCUMENTS.map((d) => [d.key, docOf(m, d.key)]));
    await downloadHandoffZip({ id: m.id, title: m.title || '회의 문서', docs });
  };

  const onFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setError(''); setReports(null);
    const all = parseChanges(await file.text());
    const done = new Set(useMeetingStore.getState().currentMeeting?.devChangeIds ?? []);
    const fresh = all.filter((c) => !done.has(c.id));
    setSkipped(all.length - fresh.length);
    if (!all.length) setError('변경 항목을 찾지 못했어요. "## 제목" 아래에 "- 바뀐 것:"을 적는 CHANGES.md 형식인지 확인해 주세요.');
    setChanges(fresh);
  };

  const run = async () => {
    const start = useMeetingStore.getState().currentMeeting;
    if (!changes?.length || !start) return;
    setRunning(true); setError('');
    const { recordDocVersion, updateCurrentMeeting, setDocStatus } = useMeetingStore.getState();
    try {
      const out = await applyDevChanges(changes, {
        getDoc: (t) => docOf(useMeetingStore.getState().currentMeeting, t),
        saveDoc: (t, before, after, note) => {
          recordDocVersion(start.id, t, before, 'dev-sync', note);
          updateCurrentMeeting({ [docTypeToField(t)]: after });
          setDocStatus(start.id, t, 'latest');
        },
        editDoc: async (body) => {
          const res = await authedFetch('/api/edit-doc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          const data = await res.json().catch(() => ({}));
          // 크레딧 소진·한도 초과는 더 진행해도 실패하므로 멈춘다
          if (res.status === 402) throw new Error(data.message || data.error || '이번 달 수정 한도를 모두 사용했어요.');
          return res.ok ? data : { error: data.error || `요청 실패(${res.status})` };
        },
        onProgress: setProgress,
      }, { id: start.id, title: start.title });
      // 반영을 시도한 항목은 다시 올려도 중복 반영하지 않는다(바꿀 곳이 없던 항목 포함)
      const prev = useMeetingStore.getState().currentMeeting?.devChangeIds ?? [];
      updateCurrentMeeting({ devChangeIds: [...new Set([...prev, ...out.map((r) => r.changeId)])] });
      setReports(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : '반영 중 오류가 났어요.');
    } finally {
      setRunning(false); setProgress('');
    }
  };

  const close = () => { if (!running) { setChanges(null); setReports(null); setError(''); } };

  return (
    <>
      <input ref={fileRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="AI 개발 연계"
          disabled={disabled}
          title="문서를 AI 개발 도구로 넘기고, 개발하며 바뀐 내용을 문서에 반영"
          className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60 border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground h-10 px-3 flex-shrink-0"
        >
          <Bot className="w-4 h-4 sm:mr-2" />
          <span className="hidden sm:inline">AI 개발</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          <DropdownMenuItem onClick={() => void exportZip()}>
            <Download className="w-4 h-4 mr-2" /> AI 개발용 내보내기 (zip)
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => fileRef.current?.click()}>
            <Upload className="w-4 h-4 mr-2" /> 개발 결과 올리기 (CHANGES.md)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={changes !== null} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>개발 결과를 문서에 반영</DialogTitle>
            <DialogDescription>
              각 변경을 관련 문서 모두에 반영하고, 바뀐 문서는 이전 버전을 &quot;개발 반영&quot; 이력으로 남깁니다. 반영은 수정 크레딧을 사용합니다.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {!reports && changes && (
            <div className="space-y-2 text-sm">
              {skipped > 0 && <p className="text-muted-foreground">이미 반영한 항목 {skipped}개는 건너뜁니다.</p>}
              {changes.length === 0 && !error && <p>새로 반영할 항목이 없어요.</p>}
              <ul className="space-y-2">
                {changes.map((c) => (
                  <li key={c.id} className="rounded-md border p-2">
                    <p className="font-medium">{c.title}</p>
                    <p className="text-muted-foreground whitespace-pre-wrap">{c.change}</p>
                    <p className="text-xs text-muted-foreground">문서: {c.docs.length ? c.docs.map(title).join(', ') : '지정 없음(PRD부터 반영)'}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {reports && (
            <ul className="space-y-2 text-sm" aria-label="반영 결과">
              {reports.map((r) => (
                <li key={r.changeId} className="rounded-md border p-2">
                  <p className="font-medium">{r.title}</p>
                  <p className="text-muted-foreground">{r.changed.length ? `${r.changed.length}개 문서 수정: ${r.changed.map(title).join(', ')}` : r.note}</p>
                </li>
              ))}
            </ul>
          )}
          {running && <p className="flex items-center gap-2 text-sm" role="status"><Loader2 className="w-4 h-4 animate-spin" />{progress || '반영 중...'}</p>}
          <DialogFooter>
            {reports ? (
              <Button onClick={close}>닫기</Button>
            ) : (
              <>
                <Button variant="outline" onClick={close} disabled={running}>취소</Button>
                <Button onClick={() => void run()} disabled={running || !changes?.length}>{changes?.length ?? 0}개 반영하기</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
