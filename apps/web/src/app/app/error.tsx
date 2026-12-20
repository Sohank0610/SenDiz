'use client';
import { Alert, Button } from '@sendiz/ui';

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto grid max-w-md gap-4 py-10">
      <Alert tone="error">Something went wrong loading this page.</Alert>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
