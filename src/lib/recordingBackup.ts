// 같은 브라우저에 보관하는 임시 원본. 사용자가 삭제하기 전까지 전사 성공 후에도 유지한다.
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
interface SavedChunk { key: string; sessionId: string; seq: number; blob: Blob; duration?: number }
export interface RecoveredSession extends SessionMetadata {
  blob: Blob;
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
  return transaction<void>([SESSIONS_STORE], 'readwrite', (tx) => {
    tx.objectStore(SESSIONS_STORE).add({ sessionId, mimeType, startedAt: Date.now(), duration: 0 });
  });
}

export async function saveChunk(sessionId: string, seq: number, blob: Blob, duration: number): Promise<void> {
  return transaction<void>([CHUNKS_STORE, SESSIONS_STORE], 'readwrite', (tx) => {
    tx.objectStore(CHUNKS_STORE).add({ key: `${sessionId}:${seq}`, sessionId, seq, blob, duration });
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
      const own = (chunks.result as SavedChunk[]).sort((a, b) => a.seq - b.seq);
      if (!meta.result || !own.length) { result(null); return; }
      const missingChunks = own[own.length - 1].seq + 1 - own.length;
      result({ ...meta.result, missingChunks, blob: new Blob(own.map((chunk) => chunk.blob), { type: meta.result.mimeType }) });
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
