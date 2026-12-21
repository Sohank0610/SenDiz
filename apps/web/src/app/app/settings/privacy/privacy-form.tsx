'use client';
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { cancelAccountDeletionAction, requestAccountDeletionAction, setProductEmailsAction } from '@/server/privacy';

export function PrivacyForm(p: { productEmails: boolean; deletionDueAt: string | null; blocking: string[]; deletedWithAccount: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [confirm, setConfirm] = useState('');

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Emails</CardTitle>
          <CardDescription>Security, billing and alert emails are always sent. Tips and onboarding emails are optional.</CardDescription>
        </CardHeader>
        <CardContent>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={p.productEmails}
              disabled={pending}
              onChange={(e) => {
                const granted = e.target.checked;
                start(async () => {
                  const r = await setProductEmailsAction({ granted });
                  setMsg(r.ok ? { tone: 'success', text: granted ? 'Tips and onboarding emails switched on.' : 'Tips and onboarding emails switched off.' } : { tone: 'error', text: r.error });
                  router.refresh();
                });
              }}
            />
            Send me tips and onboarding emails
          </label>
        </CardContent>
      </Card>

      <Card className="border-coral/40">
        <CardHeader>
          <CardTitle className="text-lg text-coral">Delete my account</CardTitle>
          <CardDescription>
            Your account is deleted 30 days after you ask. You can cancel until then. Activity records kept for security are anonymised.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {p.deletionDueAt ? (
            <>
              <p>Your account will be deleted on {new Date(p.deletionDueAt).toLocaleDateString()}.</p>
              <Button
                variant="outline"
                className="justify-self-start"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await cancelAccountDeletionAction();
                    setMsg(r.ok ? { tone: 'success', text: 'Account deletion cancelled.' } : { tone: 'error', text: r.error });
                    router.refresh();
                  })
                }
              >
                Keep my account
              </Button>
            </>
          ) : p.blocking.length ? (
            <p>Before deleting your account, make someone else an owner of {p.blocking.join(', ')}, or delete it from Settings → Organization.</p>
          ) : (
            <>
              {p.deletedWithAccount.length > 0 && (
                <p>You are the only member of {p.deletedWithAccount.join(', ')}. It will be deleted with your account.</p>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="confirm-delete">Type DELETE to confirm</Label>
                <Input id="confirm-delete" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
              </div>
              <Button
                variant="destructive"
                className="justify-self-start"
                disabled={pending || confirm !== 'DELETE'}
                onClick={() =>
                  start(async () => {
                    const r = await requestAccountDeletionAction({ confirm });
                    setMsg(r.ok ? { tone: 'success', text: `Your account will be deleted on ${new Date(r.data.dueAt).toLocaleDateString()}.` } : { tone: 'error', text: r.error });
                    router.refresh();
                  })
                }
              >
                Delete my account
              </Button>
            </>
          )}
        </CardContent>
      </Card>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </>
  );
}
