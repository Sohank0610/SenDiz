'use client';
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Select } from '@sendiz/ui';
import { Briefcase, Building, Sparkles, User } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useBrowserRegion } from '@/lib/browser';
import { WorkspaceForm } from '@/components/app/workspace-form';
import { ChannelsPanel, type ChannelRow } from '@/components/workspace/channels-panel';
import { createOrgAction, finishAiStepAction, finishChannelStepAction, setUserTypeAction } from '@/server/org';
import { FirstPostStep } from './first-post-step';
import { SchedulePreviewStep } from './schedule-preview-step';

const COUNTRIES: [string, string][] = [
  ['IN', 'India'], ['US', 'United States'], ['GB', 'United Kingdom'], ['AE', 'United Arab Emirates'],
  ['SG', 'Singapore'], ['AU', 'Australia'], ['CA', 'Canada'], ['DE', 'Germany'], ['FR', 'France'],
  ['NL', 'Netherlands'], ['SA', 'Saudi Arabia'], ['BD', 'Bangladesh'], ['NP', 'Nepal'], ['LK', 'Sri Lanka'],
];

const USER_TYPES = [
  { id: 'agency', label: 'Agency', hint: 'Managing several client brands', icon: Building },
  { id: 'freelancer', label: 'Freelancer', hint: 'A few clients on my own', icon: Briefcase },
  { id: 'smb', label: 'Business team', hint: 'Marketing for our own brand', icon: Sparkles },
  { id: 'creator', label: 'Creator', hint: 'Growing my personal brand', icon: User },
] as const;

function Steps({ step }: { step: number }) {
  return (
    <ol className="mb-2 flex gap-2" aria-label={`Step ${step} of 6`}>
      {[1, 2, 3, 4, 5, 6].map((n) => (
        <li key={n} className={`h-1.5 flex-1 rounded-full ${n <= step ? 'bg-primary' : 'bg-muted'}`} />
      ))}
    </ol>
  );
}

export function Onboarding({
  step,
  org,
  firstWorkspace,
  channels,
  telegramBot,
  notice,
  firstPostId,
  notSetUp,
}: {
  notSetUp?: string[];
  step: 1 | 2 | 3 | 4 | 5 | 6;
  firstPostId?: string | null;
  org: { id: string; country: string } | null;
  firstWorkspace?: { id: string; slug: string; primaryLanguage: string; timezone?: string } | null;
  channels?: ChannelRow[];
  telegramBot?: string;
  notice?: { tone: 'success' | 'error'; text: string };
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const region = useBrowserRegion();
  const [chosenCountry, setCountry] = useState<string | null>(null);
  // Default the country from the browser locale (e.g. en-IN -> IN), else India.
  const country = chosenCountry ?? (region && COUNTRIES.some(([c]) => c === region) ? region : 'IN');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <Card className={step >= 4 ? 'w-full max-w-2xl' : 'w-full max-w-lg'}>
      <CardHeader>
        <Steps step={step} />
        {step === 1 && (
          <>
            <CardTitle>Create your organization</CardTitle>
            <CardDescription>This is the account you&apos;ll be billed on. You can add many brands to it.</CardDescription>
          </>
        )}
        {step === 2 && (
          <>
            <CardTitle>What describes you best?</CardTitle>
            <CardDescription>We&apos;ll tailor SenDiz to how you work.</CardDescription>
          </>
        )}
        {step === 4 && (
          <>
            <CardTitle>Connect your first channel</CardTitle>
            <CardDescription>Pick where this brand posts. You can add more anytime in workspace settings.</CardDescription>
          </>
        )}
        {step === 5 && (
          <>
            <CardTitle>Write your first post with AI</CardTitle>
            <CardDescription>Tell us what&apos;s new and we&apos;ll draft three options in your brand&apos;s language.</CardDescription>
          </>
        )}
        {step === 6 && (
          <>
            <CardTitle>Schedule it, then see what your client sees</CardTitle>
            <CardDescription>Pick a time. Then open the page your client gets to approve it, with no login needed.</CardDescription>
          </>
        )}
        {step === 3 && (
          <>
            <CardTitle>Add your first workspace</CardTitle>
            <CardDescription>One workspace per brand or client, with its own channels, calendar and approvals.</CardDescription>
          </>
        )}
      </CardHeader>
      <CardContent className="grid gap-4">
        {step === 1 && (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              start(async () => {
                const r = await createOrgAction({ name, country });
                if (!r.ok) return setError(r.error);
                router.replace('/onboarding');
                router.refresh();
              });
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="org">Organization or agency name</Label>
              <Input id="org" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="country">Country</Label>
              <Select id="country" value={country} onChange={(e) => setCountry(e.target.value)}>
                {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </Select>
              <p className="text-xs text-muted-foreground">
                {country === 'IN' ? 'Prices in INR with GST invoices. Pay by UPI or card.' : 'Prices in USD. Taxes handled at checkout.'}
              </p>
            </div>
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" disabled={pending || name.trim().length < 2}>Continue</Button>
          </form>
        )}
        {step === 2 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {USER_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={pending}
                className="flex items-start gap-3 rounded-lg border p-4 text-left hover:border-primary focus-visible:outline-2 disabled:opacity-50"
                onClick={() =>
                  start(async () => {
                    const r = await setUserTypeAction({ userType: t.id });
                    if (!r.ok) return setError(r.error);
                    router.replace('/onboarding');
                    router.refresh();
                  })
                }
              >
                <t.icon className="mt-0.5 size-5 text-primary" />
                <span>
                  <span className="block font-medium">{t.label}</span>
                  <span className="block text-sm text-muted-foreground">{t.hint}</span>
                </span>
              </button>
            ))}
            {error && <Alert tone="error" className="sm:col-span-2">{error}</Alert>}
          </div>
        )}
        {step === 3 && org && (
          <WorkspaceForm orgId={org.id} country={org.country} submitLabel="Continue" onDone={() => { router.replace('/onboarding'); router.refresh(); }} />
        )}
        {step === 4 && firstWorkspace && (
          <>
            <ChannelsPanel workspaceId={firstWorkspace.id} returnTo="/onboarding" channels={channels ?? []} telegramBot={telegramBot} notice={notice} notSetUp={notSetUp} />
            <div className="flex justify-end gap-2">
              <Button variant={channels?.length ? 'default' : 'ghost'} disabled={pending} onClick={() => start(async () => {
                await finishChannelStepAction();
                router.replace('/onboarding');
                router.refresh();
              })}>{channels?.length ? 'Continue' : 'Skip for now'}</Button>
            </div>
          </>
        )}
        {step === 5 && firstWorkspace && (
          <FirstPostStep
            workspace={firstWorkspace}
            channelIds={(channels ?? []).filter((c) => c.status === 'connected').map((c) => c.id)}
            onSkip={() => start(async () => {
              await finishAiStepAction();
              router.replace('/app');
            })}
          />
        )}
        {step === 6 && firstWorkspace && firstPostId && <SchedulePreviewStep workspace={firstWorkspace} postId={firstPostId} />}
      </CardContent>
    </Card>
  );
}
