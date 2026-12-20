'use client';
import { PACKS, type PackId } from '@sendiz/billing';
import { Button } from '@sendiz/ui';
import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { QuotaKind } from '@/lib/action';

const COPY: Record<QuotaKind, { title: string; pack: PackId | null }> = {
  ai: { title: "You've used all your AI credits", pack: 'ai1000' },
  x: { title: "You're out of X credits", pack: 'x500' },
  posts: { title: "You've reached the Free plan's 30 scheduled posts", pack: null },
  spend: { title: "Today's AI safety limit is reached", pack: null },
  wa: { title: "You've used this month's WhatsApp messages", pack: 'wa500' },
};

/** 100% of a quota: explain, and offer a pack or an upgrade (spec Phase 3 step 6). */
export function QuotaModal({ kind, message, onClose }: { kind: QuotaKind; message: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const c = COPY[kind];
  const pack = c.pack ? PACKS[c.pack] : null;
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="quota-title" className="w-[min(28rem,92vw)] rounded-lg border bg-popover p-0 text-foreground shadow-[0_0_60px_rgb(0_242_255/0.12)] backdrop:bg-black/70 backdrop:backdrop-blur-sm">
      <div className="grid gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id="quota-title" className="text-lg font-semibold">{c.title}</h2>
          <button type="button" aria-label="Close" onClick={() => ref.current?.close()}><X className="size-4" /></button>
        </div>
        <p className="text-sm text-muted-foreground">{message}</p>
        {kind !== 'spend' && (
          <div className="flex flex-wrap gap-2">
            {pack && <Button asChild><a href={`/app/billing?pack=${pack.id}`}>Buy {pack.name}</a></Button>}
            <Button asChild variant={pack ? 'outline' : 'default'}><a href="/app/billing">See plans</a></Button>
          </div>
        )}
      </div>
    </dialog>
  );
}
