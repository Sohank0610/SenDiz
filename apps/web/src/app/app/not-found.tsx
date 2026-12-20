import { Button, EmptyState } from '@sendiz/ui';
import Link from 'next/link';

export default function NotFound() {
  return (
    <EmptyState
      title="Not found"
      description="This page doesn't exist or you don't have access to it."
      action={<Button asChild><Link href="/app">Back to workspaces</Link></Button>}
    />
  );
}
