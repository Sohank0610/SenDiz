'use client';
import { Alert, Button, Card, CardContent } from '@sendiz/ui';
import { useState, useTransition } from 'react';
import { importCsvAction } from '@/server/csv';

const SAMPLE = 'datetime,text,channels,media_url,first_comment\n2027-01-20 10:30,"Fresh filter coffee, ₹99 all week ☕",all,,\n2027-01-21 18:00,"Weekend menu is live! #Pune",x,https://example.com/menu.jpg,Link in bio';

export function CsvImport({ workspaceId, onDone }: { workspaceId: string; onDone: () => void }) {
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<{ imported: number; errors: { row: number; message: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Card>
      <CardContent className="grid gap-3 p-4">
        <p className="text-sm">Up to 200 rows. Columns: <code>datetime</code> (workspace time, e.g. 2027-01-20 10:30), <code>text</code>, <code>channels</code> (names, platforms or “all”), optional <code>media_url</code> and <code>first_comment</code>.</p>
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
        <textarea aria-label="CSV contents" className="min-h-32 rounded-md border p-2 font-mono text-xs" placeholder={SAMPLE} value={csv} onChange={(e) => setCsv(e.target.value)} />
        <div className="flex gap-2">
          <Button size="sm" disabled={pending || !csv.trim()} onClick={() => start(async () => {
            setError(null);
            const r = await importCsvAction({ workspaceId, csv });
            if (!r.ok) return setError(r.error);
            setResult(r.data);
            onDone();
          })}>{pending ? 'Importing…' : 'Import'}</Button>
          <Button size="sm" variant="ghost" onClick={() => setCsv(SAMPLE)}>Use sample</Button>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {result && (
          <Alert tone={result.errors.length ? 'error' : 'success'}>
            <p>Imported {result.imported} post{result.imported === 1 ? '' : 's'}.{result.errors.length ? ` ${result.errors.length} row${result.errors.length === 1 ? '' : 's'} need fixing:` : ''}</p>
            {result.errors.length > 0 && <ul className="mt-1 list-disc pl-5">{result.errors.slice(0, 50).map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>}
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
