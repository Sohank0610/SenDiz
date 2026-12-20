import type { UsageSummary } from '@sendiz/db';
import { cn } from '@sendiz/ui';

function Bar({ label, used, total, state, note }: { label: string; used: number; total: number | null; state: 'ok' | 'warn' | 'exhausted'; note?: string }) {
  const pct = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className={cn(state === 'warn' && 'text-amber', state === 'exhausted' && 'font-medium text-coral')}>
          {total === null ? `${used} used · unlimited` : `${used} / ${total}`}
        </span>
      </div>
      {total !== null && (
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={cn('h-full', state === 'ok' ? 'bg-primary' : state === 'warn' ? 'bg-amber' : 'bg-coral')} style={{ width: `${pct}%` }} />
        </div>
      )}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/** This month's allowances (server data only). Warns at 80%, flags 100%. */
export function UsageMeters({ usage }: { usage: UsageSummary }) {
  return (
    <div className="grid gap-4">
      <Bar label="AI credits" {...usage.ai} note="Captions 1 · hashtags 1 · translation 2 per version · version per channel 10" />
      <Bar label="X credits" {...usage.x} note="1 per X post, 14 if it has a link. Your own X developer key uses none." />
      <Bar label="WhatsApp messages" {...usage.wa} note="Client approval requests and alerts (Pro and Agency)." />
      <Bar label="Scheduled posts" used={usage.posts.used} total={usage.posts.limit} state={usage.posts.state} />
    </div>
  );
}
