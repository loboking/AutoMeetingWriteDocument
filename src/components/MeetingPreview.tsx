import { ArrowUpRight, Check, FileText, Mic, Sparkles } from 'lucide-react';
import styles from '@/styles/product.module.css';

/** Illustrative product content; never represents a user's saved meeting. */
export function MeetingPreview() {
  return (
    <figure className={styles.preview} aria-label="회의가 요약과 기획 문서로 정리되는 예시">
      <div className={styles.recordingCard}>
        <span className={styles.recordingIcon}><Mic size={18} aria-hidden="true" /></span>
        <div><strong>프로젝트 킥오프 미팅</strong><span>회의 녹음 · 예시</span></div>
        <div className={styles.waveform} aria-hidden="true">
          {[12, 22, 15, 32, 21, 38, 26, 16, 30, 20, 34, 14, 24, 10].map((height, i) => <i key={i} style={{ height }} />)}
        </div>
        <span className={styles.recordingTime}>24:08</span>
      </div>
      <div className={styles.previewConnector} aria-hidden="true"><Sparkles size={15} /></div>
      <div className={styles.documentCard}>
        <div className={styles.documentTop}><span><FileText size={15} /> MEETING NOTES</span><span className={styles.completeBadge}><Check size={12} /> 요약 완료</span></div>
        <h3>좋은 아이디어의 시작</h3>
        <p className={styles.documentMeta}>프로젝트 킥오프 · 참석자 3명</p>
        <div className={styles.documentRule} />
        <p className={styles.documentLabel}>핵심 논의</p>
        <p className={styles.documentText}>팀이 같은 방향으로 나아갈 수 있도록,<br />새로운 서비스의 목표와 우선순위를 정했어요.</p>
        <p className={styles.documentLabel}>다음 할 일</p>
        <div className={styles.documentTask}><Check size={13} /> 사용자 요구사항 정리</div>
        <div className={styles.documentTask}><Check size={13} /> 핵심 기능과 개발 일정 구체화</div>
        <div className={styles.documentFooter}><span><Sparkles size={14} /> 기획 문서로 이어가기</span><ArrowUpRight size={16} /></div>
      </div>
      <figcaption className={styles.previewCaption}>대화는 기록으로, 기록은 다음 계획으로.</figcaption>
    </figure>
  );
}
