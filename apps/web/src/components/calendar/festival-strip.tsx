import { withUser } from '@sendiz/db';
import { festivalEvents } from '@sendiz/db/schema';
import { and, asc, gte, inArray, lte } from '@sendiz/db/orm';
import { Button } from '@sendiz/ui';
import { PartyPopper } from 'lucide-react';
import { db } from '@/lib/db';

/** Upcoming festivals and events (next 45 days) with a "Draft a post" shortcut. */
export async function FestivalStrip({ userId, country, workspaceSlug, today }: { userId: string; country: string; workspaceSlug: string; today: string }) {
  const until = new Date(`${today}T00:00:00Z`);
  until.setUTCDate(until.getUTCDate() + 45);
  const regions = country.toUpperCase() === 'IN' ? ['IN', 'GLOBAL'] : ['GLOBAL'];
  const events = await withUser(db(), userId, (tx) =>
    tx
      .select()
      .from(festivalEvents)
      .where(and(inArray(festivalEvents.region, regions), gte(festivalEvents.date, today), lte(festivalEvents.date, until.toISOString().slice(0, 10))))
      .orderBy(asc(festivalEvents.date))
      .limit(6),
  );
  if (!events.length) return null;
  return (
    <section aria-label="Upcoming festivals and events" className="rounded-md border p-3">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><PartyPopper className="size-4" /> Coming up</h2>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {events.map((e) => (
          <li key={e.id} className="grid gap-1 rounded-md bg-muted/50 p-2 text-sm">
            <p className="font-medium">
              {e.name} <span className="font-normal text-muted-foreground">· {new Date(`${e.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</span>
            </p>
            <p className="text-xs text-muted-foreground">{e.suggestion}</p>
            <Button asChild size="sm" variant="outline" className="justify-self-start">
              <a href={`/app/w/${workspaceSlug}/compose?festival=${e.id}`}>Draft a post</a>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
