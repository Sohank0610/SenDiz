'use client';
import { Button } from '@sendiz/ui';
import { useTransition } from 'react';
import { markAllReadAction } from '@/server/notifications';

export function MarkAllRead() {
  const [pending, start] = useTransition();
  return <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => void (await markAllReadAction()))}>Mark all read</Button>;
}
