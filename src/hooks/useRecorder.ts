import { useState, useRef, useCallback, useEffect } from 'react';
import { useObjectUrl } from './useObjectUrl';
import * as recordingBackup from '@/lib/recordingBackup';
import { MAX_AUDIO_BYTES } from '@/lib/inputPolicy';

export type RecoverableSession = recordingBackup.SessionMetadata;

export function useRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [duration, setDuration] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [backupError, setBackupError] = useState('');
  const [recordingError, setRecordingError] = useState('');
  const [backedUpSeconds, setBackedUpSeconds] = useState(0);
  // 마이크 끊김·녹음기 오류로 캡처가 강제 중단됐을 때의 안내문. continueRecording/reset 시 해제.
  const [captureInterrupted, setCaptureInterrupted] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]); // 현재 파트의 청크
  // 끝난 파트(이어서 녹음 전 파트, 복구한 파트). 파트마다 webm 헤더가 따로라 이어붙이지 않고 따로 전사한다.
  const completedPartsRef = useRef<Blob[]>([]);
  const partRef = useRef(0);
  const totalBytesRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsedMs = useRef(0);
  const activeSince = useRef<number | null>(null);
  const mimeTypeRef = useRef('audio/webm');
  const sessionIdRef = useRef('');
  const backupQueue = useRef<Promise<void>>(Promise.resolve());
  const { createObjectUrl, revokeObjectUrl } = useObjectUrl();

  const currentSeconds = useCallback(() => Math.floor((elapsedMs.current + (activeSince.current === null ? 0 : performance.now() - activeSince.current)) / 1000), []);
  const stopTimer = useCallback(() => {
    if (activeSince.current !== null) elapsedMs.current += performance.now() - activeSince.current;
    activeSince.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setDuration(currentSeconds());
  }, [currentSeconds]);
  const startTimer = useCallback(() => {
    activeSince.current = performance.now();
    timerRef.current = setInterval(() => setDuration(currentSeconds()), 1000);
  }, [currentSeconds]);
  const backupFailed = useCallback(() => setBackupError('임시 원본을 저장하지 못했습니다. 현재 화면의 녹음을 다운로드해 주세요. 새로고침하면 저장되지 않은 구간을 잃을 수 있습니다.'), []);

  const beginCapture = useCallback(async (isNewSession: boolean) => {
    setRecordingError(''); setCaptureInterrupted(null);
    if (isNewSession) { setBackupError(''); setBackedUpSeconds(0); }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;
    try {
      const preferred = 'audio/webm;codecs=opus';
      const recorder = MediaRecorder.isTypeSupported?.(preferred)
        ? new MediaRecorder(stream, { mimeType: preferred, audioBitsPerSecond: 32000 })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      mimeTypeRef.current = recorder.mimeType || 'audio/webm';
      if (isNewSession || !sessionIdRef.current) {
        sessionIdRef.current = crypto.randomUUID();
        completedPartsRef.current = [];
        partRef.current = 0;
        totalBytesRef.current = 0;
        elapsedMs.current = 0;
        setDuration(0);
        backupQueue.current = recordingBackup.startSession(sessionIdRef.current, mimeTypeRef.current).catch(backupFailed);
      } else {
        // 이어서 녹음: 같은 세션·경과시간 유지, 새 파트로 시작
        if (audioChunksRef.current.length) completedPartsRef.current.push(new Blob(audioChunksRef.current, { type: mimeTypeRef.current }));
        partRef.current += 1;
      }
      audioChunksRef.current = [];
      const sessionId = sessionIdRef.current;
      const part = partRef.current;
      let seq = 0;
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        audioChunksRef.current.push(event.data);
        totalBytesRef.current += event.data.size;
        const chunkSeq = seq++;
        const seconds = currentSeconds();
        backupQueue.current = backupQueue.current.then(async () => {
          await recordingBackup.saveChunk(sessionId, part, chunkSeq, event.data, seconds);
          setBackedUpSeconds(seconds);
        }).catch(backupFailed);
        if (totalBytesRef.current >= MAX_AUDIO_BYTES && recorder.state !== 'inactive') {
          setRecordingError('녹음이 500MB에 도달해 종료했습니다. 원본을 다운로드한 뒤 나누어 업로드해 주세요.');
          recorder.stop();
        }
      };
      recorder.onstop = () => {
        stopTimer();
        setIsRecording(false); setIsPaused(false);
        setAudioUrl(createObjectUrl(new Blob([...completedPartsRef.current, ...audioChunksRef.current], { type: mimeTypeRef.current })));
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      };
      // 마이크 뽑힘·권한 회수·장치 오류 → 무음이 녹음되지 않게 멈추고, 이어서 녹음하거나 지금까지를 변환하게 한다.
      const interrupt = (message: string) => {
        if (recorder.state === 'inactive') return;
        setCaptureInterrupted(message);
        recorder.stop();
      };
      recorder.onerror = () => interrupt('녹음 장치 오류로 중단되었습니다. 지금까지 녹음은 보존됐어요 — 이어서 녹음하거나 바로 변환할 수 있습니다.');
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => interrupt('마이크 연결이 끊겼습니다. 지금까지 녹음은 보존됐어요 — 이어서 녹음하거나 바로 변환할 수 있습니다. 마지막 구간이 누락되었을 수 있습니다.');
      });
      recorder.start(1000);
      setIsRecording(true); setIsPaused(false); startTimer();
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      throw error;
    }
  }, [backupFailed, createObjectUrl, currentSeconds, startTimer, stopTimer]);

  const startRecording = useCallback(() => beginCapture(true), [beginCapture]);
  // 이어서 녹음: 기존 세션·파트 유지, 새 파트로 스트림만 붙인다. 이전 "완료" 재생 URL은 무효화.
  const continueRecording = useCallback(async () => {
    revokeObjectUrl();
    setAudioUrl(null);
    await beginCapture(false);
  }, [beginCapture, revokeObjectUrl]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state !== 'inactive') mediaRecorderRef.current?.stop();
  }, []);
  const pauseRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause(); setIsPaused(true); stopTimer();
    }
  }, [stopTimer]);
  const resumeRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'paused') {
      mediaRecorderRef.current.resume(); setIsPaused(false); startTimer();
    }
  }, [startTimer]);
  const getAudioParts = useCallback((): Blob[] => {
    const parts = [...completedPartsRef.current];
    if (audioChunksRef.current.length) parts.push(new Blob(audioChunksRef.current, { type: mimeTypeRef.current }));
    return parts;
  }, []);
  const getAudioBlob = useCallback(() => {
    const parts = getAudioParts();
    return parts.length ? new Blob(parts, { type: mimeTypeRef.current }) : null;
  }, [getAudioParts]);

  const reset = useCallback(() => {
    const sessionId = sessionIdRef.current;
    // 마지막 청크의 commit 이후 삭제하여 뒤늦게 백업이 되살아나지 않도록 한다.
    if (sessionId) backupQueue.current = backupQueue.current.then(() => recordingBackup.deleteSession(sessionId)).catch(backupFailed);
    setIsRecording(false); setIsPaused(false); setDuration(0); setAudioUrl(null);
    setBackupError(''); setRecordingError(''); setBackedUpSeconds(0); setCaptureInterrupted(null);
    audioChunksRef.current = []; completedPartsRef.current = []; partRef.current = 0; totalBytesRef.current = 0;
    sessionIdRef.current = ''; elapsedMs.current = 0;
    revokeObjectUrl();
  }, [backupFailed, revokeObjectUrl]);

  const listRecoverableSessions = useCallback(async () => {
    try { return (await recordingBackup.listSessions()).filter((session) => session.sessionId !== sessionIdRef.current); }
    catch { backupFailed(); return []; }
  }, [backupFailed]);
  const recoverSession = useCallback(async (sessionId: string) => {
    try {
      const recovered = await recordingBackup.recoverSession(sessionId);
      if (!recovered) return false;
      sessionIdRef.current = sessionId;
      mimeTypeRef.current = recovered.mimeType;
      // 파트별로 복원해 각각 전사한다. 이어서 녹음하면 다음 파트 번호부터 저장.
      completedPartsRef.current = recovered.parts;
      audioChunksRef.current = [];
      partRef.current = recovered.parts.length - 1;
      totalBytesRef.current = recovered.blob.size;
      // 구버전 백업에 길이가 없으면 0(미확인). 복구까지 지난 벽시계 시간을 길이로 사용하지 않는다.
      elapsedMs.current = (recovered.duration ?? 0) * 1000;
      setDuration(recovered.duration ?? 0); setBackedUpSeconds(recovered.duration ?? 0);
      setRecordingError(recovered.missingChunks
        ? `백업 중간에 ${recovered.missingChunks}개 구간이 없습니다. 일부만 복구되었으며 재생이 안 될 수도 있습니다.`
        : '저장된 구간을 복구했습니다. 종료 직전 미저장 구간이나 중단 중의 음성은 복구할 수 없습니다. 재생해서 확인해 주세요.');
      setAudioUrl(createObjectUrl(recovered.blob));
      return true;
    } catch { backupFailed(); return false; }
  }, [backupFailed, createObjectUrl]);
  const discardRecoverableSession = useCallback(async (sessionId: string) => {
    try { await recordingBackup.deleteSession(sessionId); return true; }
    catch { backupFailed(); return false; }
  }, [backupFailed]);

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.stop(); // 가능한 경우 마지막 dataavailable을 백업한다. 브라우저 종료 시에는 보장되지 않는다.
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    revokeObjectUrl();
  }, [revokeObjectUrl]);

  return { isRecording, isPaused, duration, audioUrl, backupError, recordingError, backedUpSeconds, captureInterrupted,
    startRecording, continueRecording, stopRecording, pauseRecording, resumeRecording, getAudioBlob, getAudioParts, reset,
    listRecoverableSessions, recoverSession, discardRecoverableSession };
}
