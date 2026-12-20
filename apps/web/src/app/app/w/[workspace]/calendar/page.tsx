import { addDays, addMonths, endOfMonth, endOfWeek, format, parseISO, startOfMonth, startOfWeek } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import { requireUser } from '@/lib/auth';
import { calendarPosts } from '@/lib/calendar-data';
import { loadWorkspace } from '@/lib/workspace';
import { Calendar } from '@/components/calendar/calendar';
import { FestivalStrip } from '@/components/calendar/festival-strip';
import { getCurrentOrg } from '@/lib/tenancy';

export const metadata = { title: 'Calendar' };

export default async function CalendarPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ view?: string; date?: string; scheduled?: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const sp = await searchParams;
  const { ws, access } = await loadWorkspace(user.id, workspace);
  const view = sp.view === 'week' || sp.view === 'list' ? sp.view : 'month';
  const today = format(toZonedTime(new Date(), ws.timezone), 'yyyy-MM-dd');
  const anchor = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? parseISO(sp.date) : parseISO(today);
  const [from, to] =
    view === 'week'
      ? [startOfWeek(anchor, { weekStartsOn: 1 }), addDays(endOfWeek(anchor, { weekStartsOn: 1 }), 1)]
      : view === 'list'
        ? [anchor, addDays(anchor, 60)]
        : [startOfWeek(startOfMonth(anchor), { weekStartsOn: 1 }), addDays(endOfWeek(endOfMonth(anchor), { weekStartsOn: 1 }), 1)];
  const fromLocal = format(from, 'yyyy-MM-dd');
  const toLocal = format(to, 'yyyy-MM-dd');
  const [items, org] = await Promise.all([calendarPosts(user.id, ws.id, ws.timezone, fromLocal, toLocal), getCurrentOrg(user.id)]);
  return (
    <div className="grid gap-4">
    <FestivalStrip userId={user.id} country={org?.country ?? 'IN'} workspaceSlug={ws.slug} today={today} />
    <Calendar
      workspace={{ id: ws.id, slug: ws.slug, timezone: ws.timezone }}
      view={view}
      anchor={format(anchor, 'yyyy-MM-dd')}
      today={today}
      from={fromLocal}
      to={toLocal}
      prev={format(view === 'week' ? addDays(anchor, -7) : view === 'list' ? addDays(anchor, -60) : addMonths(anchor, -1), 'yyyy-MM-dd')}
      next={format(view === 'week' ? addDays(anchor, 7) : view === 'list' ? addDays(anchor, 60) : addMonths(anchor, 1), 'yyyy-MM-dd')}
      posts={items}
      canManage={access.workspaceRole === 'manager'}
      justScheduled={sp.scheduled === '1'}
    />
    </div>
  );
}
