'use client';
import { Alert, Badge, Button, EmptyState } from '@sendiz/ui';
import { Images, Trash2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { uploadAll, uploadFile } from '@/lib/upload-client';
import { deleteMediaAction } from '@/server/media';

interface Item {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  scanStatus: 'pending' | 'clean' | 'infected' | 'rejected';
  rejectReason: string | null;
  previewUrl: string | null;
}

export function Library({ workspaceId, items, canEdit }: { workspaceId: string; items: Item[]; canEdit: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<number, number>>({});
  const parts = Object.values(progress);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-4">
      {canEdit && (
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={pending} onClick={() => input.current?.click()}><Upload /> {parts.length ? `Uploading ${Math.round(parts.reduce((a, b) => a + b, 0) / parts.length)}%` : 'Upload'}</Button>
          <span className="text-xs text-muted-foreground">Images up to 20 MB, videos up to 1 GB. Every file is checked and stripped of location data.</span>
          <input ref={input} type="file" hidden multiple accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; start(async () => {
            setError(null);
            setProgress(Object.fromEntries(files.map((f, i) => [i, 0])));
            await uploadAll(files.map((f, i) => ({ f, i })), async ({ f, i }) => {
              const r = await uploadFile(workspaceId, f, (p) => setProgress((cur) => ({ ...cur, [i]: p })));
              setProgress((cur) => ({ ...cur, [i]: 100 }));
              if (!r.ok) setError(`${f.name}: ${r.error}`);
            });
            setProgress({});
            router.refresh();
          }); }} />
        </div>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {items.length === 0 ? (
        <EmptyState icon={<Images className="size-8" />} title="No media yet" description="Upload images and videos to reuse them across posts." />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {items.map((m) => (
            <figure key={m.id} className="grid gap-1 rounded-md border p-2">
              <div className="flex aspect-square items-center justify-center overflow-hidden rounded bg-muted text-xs">
                {m.previewUrl && m.mime.startsWith('image/') ? (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
                  <img src={m.previewUrl} alt={m.name} className="h-full w-full object-cover" />
                ) : (
                  <span>{m.mime.startsWith('video/') ? 'Video' : m.scanStatus === 'pending' ? 'Checking…' : 'Blocked'}</span>
                )}
              </div>
              <figcaption className="flex items-center justify-between gap-1 text-xs">
                <span className="truncate" title={m.name}>{m.name}</span>
                {m.scanStatus === 'clean' ? <Badge tone="success">ok</Badge> : m.scanStatus === 'pending' ? <Badge>scan</Badge> : <Badge tone="danger" title={m.rejectReason ?? ''}>blocked</Badge>}
              </figcaption>
              <span className="text-[10px] text-muted-foreground">{(m.bytes / 1024 / 1024).toFixed(1)} MB{m.width ? ` · ${m.width}×${m.height}` : ''}</span>
              {canEdit && <Button size="sm" variant="ghost" aria-label={`Delete ${m.name}`} disabled={pending} onClick={() => start(async () => { await deleteMediaAction({ workspaceId, assetId: m.id }); router.refresh(); })}><Trash2 /></Button>}
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
