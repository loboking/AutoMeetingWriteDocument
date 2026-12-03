'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { PrdViewer } from '@/components/PrdViewer';
import { PageContainer } from '@/components/layout/PageContainer';
import { useMeetingStore } from '@/store/meetingStore';
import { Loader2, AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { Brand } from '@/components/Brand';
import { Button } from '@/components/ui/button';

export default function SharedPage() {
  const params = useParams();
  const router = useRouter();
  const { setCurrentMeeting } = useMeetingStore();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadSharedDocument() {
      try {
        const response = await fetch(`/api/share?id=${params.id}`);
        if (!response.ok) throw new Error('문서를 찾을 수 없습니다');
        const { meeting } = await response.json();
        setCurrentMeeting(meeting);
      } catch (err) {
        setError(err instanceof Error ? err.message : '알 수 없는 오류');
      } finally {
        setLoading(false);
      }
    }
    loadSharedDocument();
  }, [params.id, setCurrentMeeting]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center" role="status">
          <Loader2 className="w-12 h-12 animate-spin mx-auto mb-4 text-slate-600" />
          <p className="text-slate-600">문서를 불러오는 중...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen p-5 bg-background">
        <div className="text-center max-w-md rounded-2xl bg-card border border-border p-8">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h1 className="text-xl font-bold mb-2">문서를 찾을 수 없습니다</h1>
          <p className="text-muted-foreground mb-6 leading-relaxed">공유 링크가 만료되었거나 삭제되었을 수 있어요. 링크를 확인한 뒤 다시 열어 주세요.</p>
          <Button
            onClick={() => router.push('/')}
          >
            워크스페이스로
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card px-5 py-5 pr-28"><Link href="/" aria-label="워크스페이스로"><Brand /></Link></header>
      <PageContainer width="wide" className="py-7 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6"><h1 className="text-xl font-semibold">공유받은 기획 문서</h1><Button variant="outline" onClick={() => router.push('/')}>내 워크스페이스로</Button></div>
        <PrdViewer />
      </PageContainer>
    </div>
  );
}
