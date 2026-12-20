import { PLATFORMS, type PlatformId } from '@sendiz/adapters/client';
import { Card } from '@sendiz/ui';
import type { ComposerChannel } from '@/lib/composer-data';
import { PlatformIcon } from '../workspace/platform-icon';

function Bubble({ channel, body, reply }: { channel: ComposerChannel; body: string; reply?: boolean }) {
  return (
    <div className={reply ? 'ml-6 border-l pl-3' : ''}>
      <div className="flex items-center gap-2">
        {channel.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote avatar
          <img src={channel.avatarUrl} alt="" className="size-8 rounded-full" />
        ) : (
          <PlatformIcon platform={channel.platform} className="size-8 rounded-full" />
        )}
        <span className="truncate text-sm font-semibold">{channel.displayName}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm">{body || <span className="text-muted-foreground">Nothing to post yet</span>}</p>
    </div>
  );
}

/** Approximate native preview per platform (text is rendered as plain text, never as HTML). */
export function Preview({ channel, text, thread, firstComment, media }: { channel: ComposerChannel; text: string; thread: string[] | null; firstComment: string | null; media: string[] }) {
  const name = PLATFORMS[channel.platform as PlatformId]?.name ?? channel.platform;
  return (
    <Card className="grid gap-3 p-4">
      <span className="flex items-center gap-1 text-xs text-muted-foreground"><PlatformIcon platform={channel.platform} className="size-4 text-[8px]" /> {name}</span>
      <Bubble channel={channel} body={text} />
      {media.length > 0 && (
        <div className={`grid gap-1 ${media.length > 1 ? 'grid-cols-2' : ''}`}>
          {media.slice(0, 4).map((src) => (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
            <img key={src} src={src} alt="" className="aspect-video w-full rounded object-cover" />
          ))}
        </div>
      )}
      {thread?.map((p, i) => <Bubble key={i} channel={channel} body={p} reply />)}
      {firstComment && <Bubble channel={channel} body={firstComment} reply />}
    </Card>
  );
}
