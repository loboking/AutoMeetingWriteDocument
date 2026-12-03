import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, FileText, Layers, Mic } from 'lucide-react';
import { Brand } from '@/components/Brand';
import { MeetingPreview } from '@/components/MeetingPreview';
import styles from '@/styles/product.module.css';

export const metadata: Metadata = {
  title: 'MeetingAutoDocs — 대화가 계획이 되는 곳',
  description: '회의를 녹음하고, 핵심을 정리하고, 14종 기획 문서로 연결하세요. 회의부터 기획까지 이어지는 나만의 워크스페이스.',
};

const features = [
  { number: '01', icon: Mic, title: '대화의 순간을 담고', description: '실시간 녹음, 음성·문서 파일 업로드, 텍스트 입력. 회의가 시작되는 방식에 맞춰 편하게 기록하세요.' },
  { number: '02', icon: FileText, title: '중요한 내용을 정리하고', description: '긴 대화에서 핵심 논의, 결정 사항, 다음 할 일을 찾아 정리합니다. 화자별 전사와 요약을 함께 확인하세요.' },
  { number: '03', icon: Layers, title: '실행할 계획으로 이어가요', description: '하나 또는 여러 회의록을 모아 기획 문서로 만듭니다. PRD부터 개발 일정까지, 프로젝트의 다음 단계를 준비하세요.' },
];
const documentTypes = ['PRD', '유저 스토리', '기능 목록', '화면 목록', 'API 명세', '와이어프레임', '스토리보드', '테스트 계획', '테스트 케이스', '데이터베이스', 'WBS', '배포 계획', '플로우차트', '정보 구조'];

export default function AboutPage() {
  return (
    <div className={styles.authPage}>
      <header className={styles.nav}>
        <Link href="/about" aria-label="MeetingAutoDocs 소개"><Brand /></Link>
        <nav className={styles.navLinks} aria-label="서비스 안내">
          <a href="#how-it-works" className="hidden sm:inline">사용 방법</a>
          <Link href="/pricing">요금제</Link>
          <Link href="/" className="font-semibold text-primary">로그인 <span aria-hidden="true">↗</span></Link>
        </nav>
      </header>
      <main>
        <section className={styles.landingHero}>
          <div>
            <p className={styles.eyebrow}>FROM CONVERSATION TO CREATION</p>
            <h1 className={styles.heroTitle}>좋은 대화가<br /><em>좋은 기획이 되도록.</em></h1>
            <p className={styles.heroDescription}>회의가 끝난 뒤의 일은 맡겨두세요.<br />흩어진 생각을 정리하고, 바로 시작할 수 있는<br className="hidden sm:block" /> 기획 문서로 이어드립니다.</p>
            <div className={styles.heroActions}>
              <Link href="/" className={styles.primaryLink}>무료로 시작하기 <ArrowRight size={16} aria-hidden="true" /></Link>
              <a href="#how-it-works" className="text-muted-foreground hover:text-primary">어떻게 사용하나요?</a>
            </div>
          </div>
          <MeetingPreview />
        </section>
        <section id="how-it-works" className={styles.featureSection}>
          <div className={styles.sectionInner}>
            <p className={styles.eyebrow}>A LITTLE LESS BUSYWORK</p>
            <h2 className={styles.sectionTitle}>회의부터 기획까지, 자연스럽게.</h2>
            <div className={styles.featureGrid}>
              {features.map(({ number, icon: Icon, title, description }) => (
                <article key={number}>
                  <Icon size={27} strokeWidth={1.5} aria-hidden="true" />
                  <span className="font-mono text-[11px] text-muted-foreground">STEP {number}</span>
                  <h3>{title}</h3><p>{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section className={styles.documentsSection}>
          <div>
            <p className={styles.eyebrow}>READY FOR THE NEXT STEP</p>
            <h2 className={styles.sectionTitle}>하나의 대화에서,<br />14가지 기획 문서로.</h2>
            <p className={styles.heroDescription}>기획, 설계, 개발, 테스트까지.<br />필요한 문서를 생성하고 검토한 뒤,<br />프로젝트에 맞게 다듬어 활용하세요.</p>
          </div>
          <div className={styles.documentTypes} aria-label="생성 가능한 14종 기획 문서">{documentTypes.map(type => <span key={type}>{type}</span>)}</div>
        </section>
        <section className={styles.bottomCta}>
          <h2>다음 회의부터, 조금 더 가볍게.</h2>
          <Link href="/" className={styles.primaryLink}>내 워크스페이스 시작하기 <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
      </main>
      <footer className={styles.footer}>
        <span>© {new Date().getFullYear()} MeetingAutoDocs</span>
        <div className={styles.footerLinks}><Link href="/terms">이용약관</Link><Link href="/privacy">개인정보처리방침</Link><Link href="/refund">환불 정책</Link></div>
      </footer>
    </div>
  );
}
