'use client';

import Link from 'next/link';
import { AudioLines, ArrowUpRight, BookOpen, FileText, FolderOpen, RefreshCw, Sparkles } from 'lucide-react';
import { Brand } from '@/components/Brand';
import { Button } from '@/components/ui/button';
import styles from '@/styles/workspace.module.css';

export type WorkspaceView = 'notes' | 'meetings' | 'library';
const sections = [
  { id: 'notes', label: '회의록', icon: AudioLines },
  { id: 'meetings', label: '기획서 만들기', icon: Sparkles },
  { id: 'library', label: '문서 보관함', icon: FolderOpen },
] as const;

export function WorkspaceShell({ view, onNavigate, syncing, onSync, children }: {
  view: WorkspaceView;
  onNavigate: (view: WorkspaceView) => void;
  syncing: boolean;
  onSync: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <a href="#workspace-content" className={styles.skipLink}>본문으로 건너뛰기</a>
      <aside className={styles.sidebar}>
        <Link href="/about" className={styles.brand} aria-label="MeetingAutoDocs 소개"><Brand /></Link>
        <div className={styles.workspaceName}><span>내 워크스페이스</span><span className={styles.workspaceAvatar}>M</span></div>
        <p className={styles.navLabel}>WORKSPACE</p>
        <nav aria-label="워크스페이스 메뉴" className={styles.navigation}>
          {sections.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" onClick={() => onNavigate(id)} aria-current={view === id ? 'page' : undefined}>
              <Icon size={18} aria-hidden="true" /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className={styles.sidebarBottom}>
          <div className={styles.sidebarTip}><FileText size={19} aria-hidden="true" /><strong>회의 다음의 일까지</strong><p>회의록을 모아 14종 기획 문서로 이어가세요.</p><Link href="/pricing">요금제 살펴보기 <ArrowUpRight size={14} aria-hidden="true" /></Link></div>
          <Link href="/about#how-it-works" className={styles.helpLink}><BookOpen size={16} aria-hidden="true" /> 사용 가이드 <ArrowUpRight size={14} aria-hidden="true" /></Link>
        </div>
      </aside>
      <div className={styles.body}>
        <header className={styles.topbar}>
          <div className={styles.breadcrumb}><span>워크스페이스</span><span aria-hidden="true">/</span><strong>{sections.find(s => s.id === view)?.label}</strong></div>
          <Button variant="ghost" onClick={onSync} disabled={syncing} className={styles.syncButton} aria-label="회의록과 문서 동기화">
            <RefreshCw size={16} className={syncing ? 'animate-spin' : ''} aria-hidden="true" /><span>{syncing ? '동기화 중' : '동기화'}</span>
          </Button>
        </header>
        <main id="workspace-content" tabIndex={-1} className={styles.content}>{children}</main>
      </div>
    </div>
  );
}
