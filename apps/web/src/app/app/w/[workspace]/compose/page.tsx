import { festivalEvents } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { requireUser } from '@/lib/auth';
import { composerChannels } from '@/lib/composer-data';
import { db } from '@/lib/db';
import { loadWorkspace } from '@/lib/workspace';
import { Composer } from '@/components/composer/composer';

export const metadata = { title: 'Compose' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ComposePage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ at?: string; festival?: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const sp = await searchParams;
  const { ws, access } = await loadWorkspace(user.id, workspace);
  const chans = await composerChannels(user.id, ws.id);
  const initialLocal = sp.at && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(sp.at) ? sp.at : '';
  // "Draft a post" from the festival calendar: start from the event's suggestion.
  let initialText: string | undefined;
  if (sp.festival && UUID.test(sp.festival)) {
    const [f] = await db().select().from(festivalEvents).where(eq(festivalEvents.id, sp.festival));
    if (f) initialText = `${f.name}: ${f.suggestion ?? ''}`.trim();
  }
  return (
    <Composer
      workspace={{ id: ws.id, slug: ws.slug, timezone: ws.timezone, primaryLanguage: ws.primaryLanguage }}
      channels={chans}
      canSchedule={access.workspaceRole === 'manager'}
      post={null}
      initialLocal={initialLocal}
      initialText={initialText}
    />
  );
}
