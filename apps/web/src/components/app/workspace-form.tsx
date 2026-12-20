'use client';
import { LANGUAGES } from '@sendiz/ai/languages';
import { Alert, Button, Input, Label, Select } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useBrowserTimeZone } from '@/lib/browser';
import { createWorkspaceAction } from '@/server/workspace';

const COMMON_TZ = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

export function TimezoneSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const zones = Array.from(new Set([value, ...COMMON_TZ]));
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {zones.map((z) => <option key={z} value={z}>{z}</option>)}
    </Select>
  );
}

export function LanguageSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
    </Select>
  );
}

/** Create-workspace form. Default timezone: Asia/Kolkata for India, the browser zone elsewhere. */
export function WorkspaceForm({ orgId, country, submitLabel = 'Create workspace', onDone }: { orgId: string; country: string; submitLabel?: string; onDone?: (slug: string) => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const browserTz = useBrowserTimeZone();
  const [chosenTz, setTimezone] = useState<string | null>(null);
  const timezone = chosenTz ?? (country === 'IN' ? 'Asia/Kolkata' : browserTz);
  const [language, setLanguage] = useState('en');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await createWorkspaceAction({ orgId, name, timezone, primaryLanguage: language });
          if (!r.ok) return setError(r.error);
          if (onDone) onDone(r.data.slug);
          else router.push(`/app/w/${r.data.slug}`);
          router.refresh();
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="ws-name">Brand or client name</Label>
        <Input id="ws-name" required maxLength={60} placeholder="e.g. Pune Coffee House" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="ws-tz">Time zone</Label>
          <TimezoneSelect id="ws-tz" value={timezone} onChange={setTimezone} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ws-lang">Main posting language</Label>
          <LanguageSelect id="ws-lang" value={language} onChange={setLanguage} />
        </div>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" disabled={pending || !name.trim()}>{submitLabel}</Button>
    </form>
  );
}
