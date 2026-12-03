// 같은 브라우저에 보관하는 임시 원본. 사용자가 삭제하기 전까지 전사 성공 후에도 유지한다.
// 파트(part): 마이크 끊김 뒤 "이어서 녹음"마다 MediaRecorder가 새로 만들어져 webm 헤더가 다시 나온다.
// 한 Blob으로 이어붙이면 디코더·전사가 뒷부분을 버리므로 파트별로 보관·전사한다. part가 없는 옛 레코드는 파트 0.
const DB_NAME = 'recording-backup';
const DB_VERSION = 2;
const CHUNKS_STORE = 'chunks';
const SESSIONS_STORE = 'sessions';

export interface SessionMetadata {
  sessionId: string;
  mimeType: string;
  startedAt: number;
  duration?: number;
}
interface SavedChunk { key: string; sessionId: string; part?: number; seq: number; blob: Blob; duration?: number }
export interface ChunkRecord { part?: number; seq: number; blob: Blob }

// 청크를 파트별로 묶어 순서대로 반환(순수 함수 — 테스트 대상).
export function groupIntoParts(records: ChunkRecord[]): Blob[][] {
  const byPart = new Map<number, ChunkRecord[]>();
  for (const r of records) {
    const p = r.part ?? 0;
    if (!byPart.has(p)) byPart.set(p, []);
    byPart.get(p)!.push(r);
  }
  return [...byPart.keys()].sort((a, b) => a - b).map((p) => byPart.get(p)!.sort((a, b) => a.seq - b.seq).map((r) => r.blob));
}

// 파트마다 seq가 0부터라, 빠진 구간 수는 파트별 (마지막 seq + 1 - 개수)의 합.
export function countMissing(records: ChunkRecord[]): number {
  const last = new Map<number, { max: number; n: number }>();
  for (const r of records) {
    const p = r.part ?? 0;
    const cur = last.get(p) ?? { max: -1, n: 0 };
    last.set(p, { max: Math.max(cur.max, r.seq), n: cur.n + 1 });
  }
  return [...last.values()].reduce((sum, { max, n }) => sum + (max + 1 - n), 0);
}
export interface RecoveredSession extends SessionMetadata {
  parts: Blob[]; // 파트별 Blob(각각 완전한 webm). 전사는 이 단위로.
  blob: Blob; // 전체 이어붙임(재생·다운로드용 — 첫 파트만 재생될 수 있음).
  missingChunks: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const chunks = db.objectStoreNames.contains(CHUNKS_STORE)
        ? req.transaction!.objectStore(CHUNKS_STORE)
        : db.createObjectStore(CHUNKS_STORE, { keyPath: 'key' });
      if (!chunks.indexNames.contains('sessionId')) chunks.createIndex('sessionId', 'sessionId');
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) db.createObjectStore(SESSIONS_STORE, { keyPath: 'sessionId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function transaction<T>(stores: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction, result: (value: T) => void) => void): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let value: T;
    // 개별 요청이 아니라 트랜잭션 commit을 기다려 용량 부족에 따른 abort도 실패로 전달한다.
    tx.oncomplete = () => { db.close(); resolve(value); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error ?? new Error('녹음 백업 저장 실패')); };
    try { run(tx, (next) => { value = next; }); }
    catch (error) { tx.abort(); reject(error); }
  });
}

export async function startSession(sessionId: string, mimeType: string): Promise<void> {
  // 영구 저장 요청: 승인되면 저장공간 부족 시 브라우저가 이 DB를 임의로 지우지 않는다. 거부돼도 동작엔 영향 없음.
  navigator.storage?.persist?.().catch(() => {});
  return transaction<void>([SESSIONS_STORE], 'readwrite', (tx) => {
    tx.objectStore(SESSIONS_STORE).add({ sessionId, mimeType, startedAt: Date.now(), duration: 0 });
  });
}

export async function saveChunk(sessionId: string, part: number, seq: number, blob: Blob, duration: number): Promise<void> {
  return transaction<void>([CHUNKS_STORE, SESSIONS_STORE], 'readwrite', (tx) => {
    tx.objectStore(CHUNKS_STORE).add({ key: `${sessionId}:${part}:${seq}`, sessionId, part, seq, blob, duration });
    const sessions = tx.objectStore(SESSIONS_STORE);
    const req = sessions.get(sessionId);
    req.onsuccess = () => {
      if (!req.result) { tx.abort(); return; }
      sessions.put({ ...req.result, duration });
    };
  });
}

export async function listSessions(): Promise<SessionMetadata[]> {
  return transaction([SESSIONS_STORE], 'readonly', (tx, result) => {
    const req = tx.objectStore(SESSIONS_STORE).getAll();
    req.onsuccess = () => result(req.result);
  });
}

export async function recoverSession(sessionId: string): Promise<RecoveredSession | null> {
  return transaction([SESSIONS_STORE, CHUNKS_STORE], 'readonly', (tx, result) => {
    const meta = tx.objectStore(SESSIONS_STORE).get(sessionId);
    const chunks = tx.objectStore(CHUNKS_STORE).index('sessionId').getAll(sessionId);
    chunks.onsuccess = () => {
      const own = chunks.result as SavedChunk[];
      if (!meta.result || !own.length) { result(null); return; }
      const type = meta.result.mimeType;
      const parts = groupIntoParts(own).map((g) => new Blob(g, { type }));
      result({ ...meta.result, missingChunks: countMissing(own), parts, blob: new Blob(parts, { type }) });
    };
  });
}

export async function deleteSession(sessionId: string): Promise<void> {
  return transaction<void>([CHUNKS_STORE, SESSIONS_STORE], 'readwrite', (tx) => {
    const chunks = tx.objectStore(CHUNKS_STORE);
    const cursor = chunks.index('sessionId').openKeyCursor(sessionId);
    cursor.onsuccess = () => {
      if (cursor.result) { chunks.delete(cursor.result.primaryKey); cursor.result.continue(); }
    };
    tx.objectStore(SESSIONS_STORE).delete(sessionId);
  });
}
