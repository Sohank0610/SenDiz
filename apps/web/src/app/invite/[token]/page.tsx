import { AuthFrame } from '@/components/brand/auth-frame';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import Link from 'next/link';
import { getSessionUser } from '@/lib/auth';
import { AcceptInvite } from './accept-invite';

export const metadata = { title: 'Accept invite', robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await getSessionUser();
  return (
    <AuthFrame>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Join your team on SenDiz</CardTitle>
          <CardDescription>
            {user ? `Signed in as ${user.email}.` : 'Sign in or create an account with the email address the invite was sent to.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {user ? (
            <AcceptInvite token={token} />
          ) : (
            <Button asChild className="w-full">
              <Link href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}>Sign in to accept</Link>
            </Button>
          )}
        </CardContent>
      </Card>
    </AuthFrame>
  );
}
