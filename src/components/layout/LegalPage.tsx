import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Brand } from '@/components/Brand';

export function LegalPage({ active, children }: { active: string; children: React.ReactNode }) {
  return <div className="min-h-screen bg-background">
    <header className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-5 px-5 py-6 sm:px-8">
      <Link href="/about" aria-label="MeetingAutoDocs 소개"><Brand /></Link>
      <Link href="/" className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><ArrowLeft size={16} aria-hidden="true" />워크스페이스로</Link>
    </header>
    <nav aria-label="서비스 정책" className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-4 py-3">
      {[['/terms', '이용약관'], ['/privacy', '개인정보처리방침'], ['/refund', '환불 정책']].map(([href, label]) => <Link key={href} href={href} aria-current={active === href ? 'page' : undefined} className={`flex min-h-11 items-center whitespace-nowrap rounded-lg px-3 text-sm ${active === href ? 'bg-secondary font-medium text-primary' : 'text-muted-foreground hover:bg-muted'}`}>{label}</Link>)}
    </nav>
    <main className="mx-4 mb-12 rounded-2xl border border-border bg-card sm:mx-auto sm:max-w-3xl">{children}</main>
  </div>;
}
