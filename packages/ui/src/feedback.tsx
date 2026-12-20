import * as React from 'react';
import { cn } from './cn';

export const Skeleton = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('animate-pulse rounded-md bg-muted', className)} aria-hidden {...p} />
);

export const Badge = ({
  className,
  tone = 'default',
  ...p
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: 'default' | 'success' | 'warning' | 'danger' }) => (
  <span
    className={cn(
      'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider',
      tone === 'default' && 'bg-secondary text-secondary-foreground',
      tone === 'success' && 'border-emerald/30 bg-emerald/10 text-emerald',
      tone === 'warning' && 'border-amber/30 bg-amber/10 text-amber',
      tone === 'danger' && 'border-coral/30 bg-coral/10 text-coral',
      className,
    )}
    {...p}
  />
);

export const Alert = ({
  className,
  tone = 'info',
  ...p
}: React.HTMLAttributes<HTMLDivElement> & { tone?: 'info' | 'error' | 'success' | 'warning' }) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={cn(
      'rounded-md border px-4 py-3 text-sm',
      tone === 'info' && 'border-cyan/25 bg-cyan/5 text-cyan',
      tone === 'error' && 'border-coral/30 bg-coral/10 text-coral',
      tone === 'success' && 'border-emerald/30 bg-emerald/10 text-emerald',
      tone === 'warning' && 'border-amber/30 bg-amber/10 text-amber',
      className,
    )}
    {...p}
  />
);

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="glass flex flex-col items-center justify-center gap-3 rounded-lg border-dashed p-10 text-center">
      {icon ? <div className="text-muted-foreground">{icon}</div> : null}
      <h3 className="text-sm font-bold">{title}</h3>
      {description ? <p className="max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action}
    </div>
  );
}
