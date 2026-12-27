'use client';
import { useEffect } from 'react';

/**
 * Leaves the current page with a full load. A layout must not `redirect()` to a page it also
 * wraps: on client navigation the router keeps the layout's redirect and repeats it forever.
 */
export function FullPageRedirect({ to }: { to: string }) {
  useEffect(() => window.location.replace(to), [to]);
  return <p className="p-10 text-center text-sm text-muted-foreground" role="status">Loading…</p>;
}
