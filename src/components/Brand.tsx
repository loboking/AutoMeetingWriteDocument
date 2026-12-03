import { AudioLines } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 text-[17px] font-semibold tracking-tight', className)}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <AudioLines className="size-5" aria-hidden="true" />
      </span>
      <span>Meeting<span className="font-normal text-muted-foreground">AutoDocs</span></span>
    </span>
  );
}
