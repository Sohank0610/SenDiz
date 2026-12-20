import { Badge } from '@sendiz/ui';

export type ChannelStatus = 'connected' | 'expiring' | 'broken' | 'rate_limited';

/** Channel health badge (spec Phase 2 step 3). */
export function ChannelBadge({ status, expiresAt }: { status: ChannelStatus; expiresAt?: Date | string | null }) {
  if (status === 'connected') return <Badge tone="success">Connected</Badge>;
  if (status === 'expiring') {
    const d = expiresAt ? new Date(expiresAt) : null;
    return <Badge tone="warning">Expires{d ? ` ${d.toLocaleDateString()}` : ' soon'}</Badge>;
  }
  if (status === 'rate_limited') return <Badge tone="warning">Rate limited</Badge>;
  return <Badge tone="danger">Disconnected</Badge>;
}
