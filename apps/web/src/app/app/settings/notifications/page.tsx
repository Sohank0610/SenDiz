import { ALERT_KINDS, orgPlan, planAlertChannels, withUser } from '@sendiz/db';
import { notificationPreferences, userContacts } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { getCurrentOrg } from '@/lib/tenancy';
import { NotificationsForm } from './notifications-form';

export const metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  const user = await requireUser();
  const org = await getCurrentOrg(user.id);
  if (!org) redirect('/onboarding');
  const [{ plan }, prefs, [contact]] = await Promise.all([
    orgPlan(db(), org.id),
    withUser(db(), user.id, (tx) => tx.select().from(notificationPreferences).where(and(eq(notificationPreferences.userId, user.id), eq(notificationPreferences.orgId, org.id)))),
    db().select().from(userContacts).where(eq(userContacts.userId, user.id)),
  ]);
  const allowed = planAlertChannels(plan);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Alerts</CardTitle>
        <CardDescription>Choose how you hear about failed posts, broken channels and client decisions. In-app alerts are always kept.</CardDescription>
      </CardHeader>
      <CardContent>
        <NotificationsForm
          orgId={org.id}
          allowed={allowed}
          kinds={Object.entries(ALERT_KINDS).map(([k, label]) => ({ kind: k, label, channels: (prefs.find((p) => p.kind === k)?.channels as string[] | undefined) ?? ['in_app', 'email'] }))}
          telegramLinked={!!contact?.telegramChatId}
          telegramAvailable={!!process.env.TELEGRAM_BOT_TOKEN && !!process.env.TELEGRAM_BOT_USERNAME}
          whatsapp={{ phone: contact?.whatsappE164 ?? '', consent: !!contact?.whatsappConsentAt, optedOut: !!contact?.whatsappOptOutAt }}
        />
      </CardContent>
    </Card>
  );
}
