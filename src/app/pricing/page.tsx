import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '@/components/Brand';
import { PageContainer } from '@/components/layout/PageContainer';
import PricingPlans from '@/components/PricingPlans';
import styles from '@/styles/product.module.css';

export const metadata: Metadata = {
  title: '요금제 — MeetingAutoDocs',
  description: '월 녹음 시간에 맞춰 고르는 요금제. 무료로 시작해 필요할 때 업그레이드하세요.',
};

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-background">
      <header className={styles.nav}>
        <Link href="/about" aria-label="MeetingAutoDocs 소개"><Brand /></Link>
        <nav className={styles.navLinks} aria-label="서비스 안내"><Link href="/about">서비스 소개</Link><Link href="/" className="font-semibold text-primary">시작하기 <span aria-hidden="true">↗</span></Link></nav>
      </header>
      <main>
        <PageContainer className="pb-16">
          <div className={styles.pricingHeading}>
            <p className={styles.eyebrow}>ROOM FOR YOUR NEXT IDEA</p>
            <h1>우리 팀의 속도에 맞게.</h1>
            <p>무료로 시작하고, 회의가 늘면 업그레이드하세요.<br />필요한 만큼 사용하고, 언제든 취소할 수 있습니다.</p>
          </div>
          <PricingPlans />
        </PageContainer>
      </main>
      <footer className={styles.footer}><span>© {new Date().getFullYear()} MeetingAutoDocs</span><div className={styles.footerLinks}><Link href="/terms">이용약관</Link><Link href="/privacy">개인정보처리방침</Link><Link href="/refund">환불 정책</Link></div></footer>
    </div>
  );
}
