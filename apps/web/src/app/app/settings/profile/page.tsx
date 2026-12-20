import { withUser } from '@sendiz/db';
import { profiles } from '@sendiz/db/schema';
import { Card, CardContent, CardHeader, CardTitle } from '@sendiz/ui';
import { eq } from '@sendiz/db/orm';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { ProfileForm } from './profile-form';

export const metadata = { title: 'Profile' };

export default async function ProfilePage() {
  const user = await requireUser();
  const [p] = await withUser(db(), user.id, (tx) => tx.select().from(profiles).where(eq(profiles.userId, user.id)));
  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">Your profile</CardTitle></CardHeader>
      <CardContent>
        <ProfileForm fullName={p?.fullName ?? user.fullName ?? ''} email={user.email} />
      </CardContent>
    </Card>
  );
}
