'use client';

import { useState } from 'react';
import { ArrowUpRight, FileText, FolderOpen, Layers, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateFormat } from '@/components/DateFormat';
import { DOCUMENTS, docTypeToField } from '@/lib/documentUtils';
import type { Meeting } from '@/types';
import styles from '@/styles/workspace.module.css';

export function DocumentLibrary({ meetings, onOpen, onDelete, onCreate }: { meetings: Meeting[]; onOpen: (meeting: Meeting) => void; onDelete: (id: string) => void; onCreate: () => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const filtered = [...meetings].filter(m => m.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) && (filter === 'all' || (filter === 'composite' ? m.isComposite : !m.isComposite))).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return (
    <section aria-labelledby="library-title">
      <div className={styles.pageHeading}><div><p className={styles.eyebrow}>LIBRARY</p><h1 id="library-title">문서 보관함</h1><p>진행 중인 프로젝트와 완성한 기획서를 한곳에서 찾으세요.</p></div><Button onClick={onCreate}><FileText size={16} aria-hidden="true" /> 새 기획서</Button></div>
      <div className={styles.listToolbar}>
        <div className={styles.search}><Search size={17} aria-hidden="true" /><Input value={query} onChange={e => setQuery(e.target.value)} placeholder="프로젝트 제목으로 검색" aria-label="프로젝트 검색" /></div>
        <select value={filter} onChange={e => setFilter(e.target.value)} aria-label="프로젝트 유형"><option value="all">모든 프로젝트</option><option value="single">단일 회의</option><option value="composite">통합 프로젝트</option></select>
      </div>
      <p className={styles.resultCount} role="status">{filtered.length}개의 프로젝트</p>
      {filtered.length ? <div className={styles.libraryGrid}>{filtered.map(meeting => {
        const generated = DOCUMENTS.filter(doc => Boolean(meeting[docTypeToField(doc.key) as keyof Meeting])).length;
        const Icon = meeting.isComposite ? Layers : FileText;
        return <article key={meeting.id} className={styles.libraryCard}>
          <div className={styles.libraryCardTop}><span className={styles.fileIcon}><Icon size={22} aria-hidden="true" /></span><span className={styles.tag}>{meeting.isComposite ? '통합 프로젝트' : '단일 회의'}</span><Button variant="ghost" size="icon" onClick={() => onDelete(meeting.id)} aria-label={`${meeting.title} 삭제`}><Trash2 size={16} aria-hidden="true" /></Button></div>
          <h2><button onClick={() => onOpen(meeting)}>{meeting.title}</button></h2>
          <p className={styles.libraryMeta}><DateFormat date={meeting.createdAt} format="date" /> · 생성한 문서 {generated} / 14</p>
          <div className={styles.documentProgress} aria-hidden="true"><span style={{ width: `${generated / 14 * 100}%` }} /></div>
          <button className={styles.openProject} onClick={() => onOpen(meeting)} aria-label={`${meeting.title} 열기`}>이어서 작업하기 <ArrowUpRight size={17} aria-hidden="true" /></button>
        </article>;
      })}</div> : <div className={styles.emptyLibrary}><FolderOpen size={34} strokeWidth={1.4} aria-hidden="true" /><h2>{query || filter !== 'all' ? '조건에 맞는 프로젝트가 없어요' : '첫 프로젝트를 시작해 보세요'}</h2><p>{query || filter !== 'all' ? '다른 검색어를 입력하거나 필터를 초기화해 보세요.' : '회의 내용으로 만든 기획서가 여기에 차곡차곡 모입니다.'}</p><Button variant="outline" onClick={query || filter !== 'all' ? () => { setQuery(''); setFilter('all'); } : onCreate}>{query || filter !== 'all' ? '검색 초기화' : '기획서 만들기'}</Button></div>}
    </section>
  );
}
