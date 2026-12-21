import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';
import { grievanceOfficer } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Grievance officer',
  description: 'Contact the SenDiz grievance officer about personal data, privacy requests or complaints under the DPDP Act 2023.',
  alternates: { canonical: '/grievance' },
  robots: { index: true, follow: true },
};

export const dynamic = 'force-dynamic';

export default function GrievancePage() {
  const { name, email } = grievanceOfficer();
  return (
    <LegalPage title="Grievance officer" intro="If you have a concern about how SenDiz handles your personal data, our grievance officer is here to help. This contact is provided under India's Digital Personal Data Protection Act 2023 and the DPDP Rules 2025.">
      <div className="glass flex flex-col gap-2 rounded-lg p-6">
        <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-foreground/60">Contact</p>
        {name || email ? (
          <>
            {name ? <p className="text-lg">{name}</p> : null}
            {email ? <p><a className="text-primary underline" href={`mailto:${email}`}>{email}</a></p> : null}
            <p className="text-sm text-muted-foreground">Grievance Officer, SenDiz</p>
          </>
        ) : (
          <p className="text-foreground/80">Grievance officer details are being updated.</p>
        )}
      </div>

      <LegalSection id="what" title="What you can raise">
        <ul>
          <li>Requests to access, correct, export or erase your personal data.</li>
          <li>Withdrawing consent, or nominating someone to act for you.</li>
          <li>Complaints about how your data was collected, used or shared.</li>
          <li>Questions from reviewers who received an approval request from a SenDiz customer.</li>
        </ul>
        <p>Signed-in users can export data and request deletion directly in <strong>Settings → Privacy</strong>, which is usually the fastest route.</p>
      </LegalSection>

      <LegalSection id="how" title="How to write to us">
        <p>Please include your name, the email address or phone number linked to SenDiz, the organisation involved if you are a reviewer, and a clear description of your request. We may need to verify your identity before acting on it.</p>
      </LegalSection>

      <LegalSection id="timeline" title="Response timeline">
        <p>We acknowledge every grievance within 48 hours and resolve it within 90 days at most. We will tell you the outcome and the reasons for it.</p>
      </LegalSection>

      <LegalSection id="escalate" title="Escalation">
        <p>If you are not satisfied with our response, or we do not respond in time, you have the right to complain to the <strong>Data Protection Board of India</strong>. Users in the EU or UK may also contact their local data protection authority. See our <Link href="/privacy">privacy policy</Link> for more about your rights.</p>
      </LegalSection>
    </LegalPage>
  );
}
