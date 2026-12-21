import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';
import { privacyContactEmail } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Data Processing Addendum',
  description: 'How SenDiz processes customer personal data as a processor: scope, sub-processors, security measures, breach notice, deletion and international transfers.',
  alternates: { canonical: '/dpa' },
  robots: { index: true, follow: true },
};

export const dynamic = 'force-dynamic';

export default function DpaPage() {
  const email = privacyContactEmail();
  return (
    <LegalPage title="Data Processing Addendum" intro="This addendum forms part of our terms of service for business customers. It sets out how SenDiz handles personal data that you put into the service, under India's DPDP Act 2023 and, where it applies, the GDPR.">
      <LegalSection id="roles" title="1. Roles">
        <p>For the content your organisation stores in SenDiz, you are the <strong>data fiduciary / controller</strong> and SenDiz is your <strong>data processor</strong>. We process that data only on your documented instructions, which are these terms, this addendum and the way you configure and use the service. If we believe an instruction breaks the law, we will tell you.</p>
      </LegalSection>

      <LegalSection id="scope" title="2. What we process">
        <ul>
          <li><strong>Subject matter:</strong> providing scheduling, approvals, publishing, AI assistance and reporting.</li>
          <li><strong>Duration:</strong> for as long as you use SenDiz, plus the deletion period below.</li>
          <li><strong>Data subjects:</strong> your users and teammates, your clients&rsquo; reviewers, and people who appear in your posts or media.</li>
          <li><strong>Categories of data:</strong> names, email addresses, phone numbers, approval decisions and comments, post content and media, social account identifiers and tokens, and usage logs.</li>
          <li><strong>Sensitive data:</strong> the service is not designed for special categories of data; please do not upload them unless needed for your posts.</li>
        </ul>
      </LegalSection>

      <LegalSection id="obligations" title="3. Our commitments">
        <ul>
          <li>Process customer data only to provide the service, and never to train AI models or for advertising.</li>
          <li>Make sure everyone with access is bound by confidentiality.</li>
          <li>Help you respond to requests from individuals (access, correction, erasure, export) through in-app tools and, where needed, direct support.</li>
          <li>Give you the information reasonably needed to show compliance, and help with data protection impact assessments where required.</li>
        </ul>
      </LegalSection>

      <LegalSection id="subprocessors" title="4. Sub-processors">
        <p>You give general authorisation for us to use the sub-processors listed on our <Link href="/subprocessors">sub-processors page</Link>. We bind each one to data protection terms at least as protective as this addendum and remain responsible for their work. We will update that page and notify account owners before adding or replacing a sub-processor, so you can object on reasonable data protection grounds; if we cannot address the objection, you may end the affected service and receive a pro-rata refund of prepaid fees for it.</p>
      </LegalSection>

      <LegalSection id="security" title="5. Security measures">
        <ul>
          <li>Encryption in transit (TLS) and AES-256-GCM encryption at rest for every third-party token and secret.</li>
          <li>Tenant isolation enforced by row-level security in the database and checked on every request.</li>
          <li>Private media storage with signed links that expire within 15 minutes, and malware scanning of uploads.</li>
          <li>Multi-factor authentication for users, HttpOnly secure session cookies, rate limiting and bot protection.</li>
          <li>Append-only audit logs kept for 1 year and monitoring with alerts for suspicious activity.</li>
          <li>Point-in-time database recovery and encrypted off-site backups, with regular restore tests.</li>
          <li>Dependency, secret and code scanning in our build pipeline.</li>
        </ul>
      </LegalSection>

      <LegalSection id="breach" title="6. Personal data breaches">
        <p>If we become aware of a personal data breach affecting your data, we will notify you without undue delay, with the details we have about what happened, the data involved, likely consequences and the steps we are taking. We will cooperate with you so you can meet your own duties to inform the Data Protection Board of India, CERT-In, supervisory authorities under the GDPR, or affected individuals.</p>
      </LegalSection>

      <LegalSection id="deletion" title="7. Return and deletion">
        <p>You can export your data at any time from Settings → Privacy. When your agreement ends or you request deletion of your organisation, we delete customer data, including media, tokens, caches and AI caches, within 30 days, except records we must keep by law, such as invoices and credit notes. Backups expire on a fixed cycle.</p>
      </LegalSection>

      <LegalSection id="transfers" title="8. International transfers">
        <p>Some sub-processors process data outside India or the EEA. We transfer personal data only where the law allows. For transfers of EU or UK personal data to countries without an adequacy decision, the European Commission&rsquo;s Standard Contractual Clauses (and the UK addendum where relevant) apply; a signed copy is available on request.</p>
      </LegalSection>

      <LegalSection id="audits" title="9. Audits">
        <p>On reasonable written request, no more than once a year unless a regulator requires it or after a breach, we will answer security questionnaires and share relevant documentation. On-site audits can be agreed in writing at your cost, with reasonable notice and confidentiality.</p>
      </LegalSection>

      <LegalSection id="contact" title="10. Contact">
        <p>To request a countersigned copy of this addendum or the Standard Contractual Clauses, or for any data protection question, contact our <Link href="/grievance">grievance officer</Link>{email ? <> at <a href={`mailto:${email}`}>{email}</a></> : null}.</p>
      </LegalSection>
    </LegalPage>
  );
}
