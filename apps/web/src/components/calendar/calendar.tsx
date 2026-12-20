'use client';
import { DndContext, PointerSensor, KeyboardSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Alert, Button, EmptyState, cn } from '@sendiz/ui';
import { addDays, format, parseISO } from 'date-fns';
import { CalendarPlus, ChevronLeft, ChevronRight, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CalendarPost } from '@/lib/calendar-data';
import { reschedulePostAction } from '@/server/posts';
import { PlatformIcon } from '../workspace/platform-icon';
import { CsvImport } from './csv-import';

const STATUS: Record<string, string> = {
  scheduled: 'border-cyan/40 bg-cyan/10',
  published: 'border-emerald/40 bg-emerald/10',
  failed: 'border-coral/40 bg-coral/10',
  partially_failed: 'border-amber/40 bg-amber/10',
  publishing: 'border-neon/40 bg-neon/10',
  draft: 'border-dashed bg-white/[0.02]',
};

interface Props {
  workspace: { id: string; slug: string; timezone: string };
  view: 'month' | 'week' | 'list';
  anchor: string;
  today: string;
  from: string;
  to: string;
  prev: string;
  next: string;
  posts: CalendarPost[];
  canManage: boolean;
  justScheduled: boolean;
}

function Chip({ p, slug, draggable }: { p: CalendarPost; slug: string; draggable: boolean }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: p.id, disabled: !draggable, data: { local: p.local } });
  return (
    <Link
      ref={setNodeRef}
      href={`/app/w/${slug}/compose/${p.id}`}
      {...(draggable ? { ...listeners, ...attributes } : {})}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cn('block truncate rounded border px-1.5 py-0.5 text-xs', STATUS[p.status] ?? 'bg-muted', isDragging && 'z-10 opacity-80 shadow', draggable && 'cursor-grab')}
      title={`${p.local.slice(11)} · ${p.status}${p.failed ? ` · ${p.failed} failed` : ''}\n${p.text}`}
    >
      <span className="mr-1 font-medium">{p.local.slice(11)}</span>
      {p.platforms.map((pl) => <PlatformIcon key={pl} platform={pl} className="mr-0.5 size-3.5 text-[7px]" />)}
      <span className="ml-1">{p.text}</span>
    </Link>
  );
}

function Cell({ id, children, className, label }: { id: string; children: React.ReactNode; className?: string; label: string }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} aria-label={label} className={cn(className, isOver && 'bg-accent ring-2 ring-primary')}>{children}</div>;
}

export function Calendar(props: Props) {
  const { workspace, view, posts, canManage } = props;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(props.justScheduled ? { tone: 'success', text: 'Scheduled.' } : null);
  const [csvOpen, setCsvOpen] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const base = `/app/w/${workspace.slug}/calendar`;
  const link = (q: Record<string, string>) => `${base}?${new URLSearchParams({ view, date: props.anchor, ...q })}`;

  // Drop target ids: "day:2027-01-15" (month: keep time of day) or "slot:2027-01-15T10" (week: new hour).
  function onDragEnd(e: DragEndEvent) {
    if (!e.over) return;
    const from = String((e.active.data.current as { local: string }).local);
    const over = String(e.over.id);
    let local: string;
    if (over.startsWith('day:')) local = `${over.slice(4)}T${from.slice(11)}`;
    else if (over.startsWith('slot:')) local = `${over.slice(5)}:${from.slice(14, 16)}`;
    else return;
    if (local === from) return;
    start(async () => {
      const r = await reschedulePostAction({ workspaceId: workspace.id, postId: String(e.active.id), local });
      if (!r.ok) setMsg({ tone: 'error', text: r.error });
      else if ('issues' in r.data) setMsg({ tone: 'error', text: r.data.issues.flatMap((i) => i.issues.map((x) => `${i.channelName}: ${x.message}`)).join(' ') });
      else setMsg({ tone: 'success', text: `Moved to ${local.replace('T', ' ')}.` });
      router.refresh();
    });
  }

  const days: string[] = [];
  for (let d = parseISO(props.from); format(d, 'yyyy-MM-dd') < props.to; d = addDays(d, 1)) days.push(format(d, 'yyyy-MM-dd'));
  const byDay = (day: string) => posts.filter((p) => p.local.startsWith(day)).sort((a, b) => a.local.localeCompare(b.local));
  const month = props.anchor.slice(0, 7);
  const sortedPosts = [...posts].sort((a, b) => a.local.localeCompare(b.local));

  const list = (
    <div className="grid gap-3">
      {sortedPosts.length === 0 ? (
        <EmptyState icon={<CalendarPlus className="size-8" />} title="Nothing scheduled" description="Write a post and pick a time, or import a CSV." action={<Button asChild><Link href={`/app/w/${workspace.slug}/compose`}>New post</Link></Button>} />
      ) : (
        [...new Set(sortedPosts.map((p) => p.local.slice(0, 10)))].map((day) => (
          <section key={day}>
            <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{format(parseISO(day), 'EEE d MMM')}</h3>
            <div className="grid gap-1">{byDay(day).map((p) => <Chip key={p.id} p={p} slug={workspace.slug} draggable={false} />)}</div>
          </section>
        ))
      )}
    </div>
  );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button asChild variant="outline" size="icon" aria-label="Previous"><Link href={link({ date: props.prev })}><ChevronLeft /></Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={link({ date: props.today })}>Today</Link></Button>
          <Button asChild variant="outline" size="icon" aria-label="Next"><Link href={link({ date: props.next })}><ChevronRight /></Link></Button>
          <span className="ml-2 font-semibold">{view === 'week' ? `Week of ${format(parseISO(props.from), 'd MMM yyyy')}` : view === 'list' ? 'Upcoming' : format(parseISO(`${month}-01`), 'MMMM yyyy')}</span>
        </div>
        <div className="flex items-center gap-1">
          {(['month', 'week', 'list'] as const).map((v) => (
            <Button key={v} asChild size="sm" variant={view === v ? 'secondary' : 'ghost'}><Link href={link({ view: v })}>{v[0]!.toUpperCase() + v.slice(1)}</Link></Button>
          ))}
          {canManage && <Button size="sm" variant="outline" onClick={() => setCsvOpen((o) => !o)}><Upload /> Import CSV</Button>}
          <Button asChild size="sm"><Link href={`/app/w/${workspace.slug}/compose`}>New post</Link></Button>
        </div>
      </div>
      {csvOpen && <CsvImport workspaceId={workspace.id} onDone={() => router.refresh()} />}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {pending && <p className="text-xs text-muted-foreground" aria-live="polite">Saving…</p>}

      {/* Below 768px the calendar becomes a list (B10). */}
      <div className="md:hidden">{list}</div>
      <div className="hidden md:block">
        {view === 'list' ? (
          list
        ) : (
          <DndContext sensors={sensors} onDragEnd={onDragEnd}>
            {view === 'month' ? (
              <div className="grid grid-cols-7 overflow-hidden rounded-md border">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="border-b bg-muted/50 px-2 py-1 text-xs font-medium">{d}</div>)}
                {days.map((day) => (
                  <Cell key={day} id={`day:${day}`} label={day} className={cn('min-h-28 border-b border-r p-1', !day.startsWith(month) && 'bg-muted/30 text-muted-foreground')}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className={cn(day === props.today && 'rounded-full bg-primary px-1.5 text-primary-foreground')}>{Number(day.slice(8))}</span>
                      {canManage && day >= props.today && <Link href={`/app/w/${workspace.slug}/compose?at=${day}T10:00`} className="opacity-0 hover:opacity-100 focus:opacity-100" aria-label={`New post on ${day}`}>+</Link>}
                    </div>
                    <div className="grid gap-0.5">{byDay(day).map((p) => <Chip key={p.id} p={p} slug={workspace.slug} draggable={canManage && p.status === 'scheduled'} />)}</div>
                  </Cell>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] overflow-hidden rounded-md border text-xs">
                <div />
                {days.map((d) => <div key={d} className={cn('border-l px-1 py-1 font-medium', d === props.today && 'text-primary')}>{format(parseISO(d), 'EEE d')}</div>)}
                {Array.from({ length: 18 }, (_, i) => i + 6).map((h) => (
                  <div key={h} className="contents">
                    <div className="border-t px-1 py-1 text-muted-foreground">{String(h).padStart(2, '0')}:00</div>
                    {days.map((d) => {
                      const hour = `${d}T${String(h).padStart(2, '0')}`;
                      return (
                        <Cell key={hour} id={`slot:${hour}`} label={`${d} ${h}:00`} className="min-h-10 border-l border-t p-0.5">
                          {posts.filter((p) => p.local.startsWith(hour)).map((p) => <Chip key={p.id} p={p} slug={workspace.slug} draggable={canManage && p.status === 'scheduled'} />)}
                        </Cell>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </DndContext>
        )}
      </div>
    </div>
  );
}
