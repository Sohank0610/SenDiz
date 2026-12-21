import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';
import { privacyContactEmail } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'What SenDiz collects, why, how long we keep it, who processes it and how to export or delete your data. Written for the DPDP Act 2023 and the GDPR.',
  alternates: { canonical: '/privacy' },
  robots: { index: true, follow: true },
};

export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  const email = privacyContactEmail();
  return (
    <LegalPage title="Privacy policy" intro="SenDiz helps agencies and brands plan, approve and publish social media posts. This page explains what personal data we handle, why, and the choices you have.">
      <LegalSection id="who" title="Who we are">
        <p>SenDiz is operated from India and serves customers in India and around the world. When you sign up and use SenDiz for your own account, we decide how your account data is used, so we act as the <strong>data fiduciary</strong> (DPDP Act) or <strong>controller</strong> (GDPR). For the content your organisation puts into SenDiz, such as posts, media and reviewer contacts, we act on your behalf as a <strong>data processor</strong>; our <Link href="/dpa">Data Processing Addendum</Link> covers that relationship.</p>
      </LegalSection>

      <LegalSection id="collect" title="What we collect">
        <ul>
          <li><strong>Account data:</strong> your name, email address, password hash (or sign-in provider identity), two-factor settings, language and time zone.</li>
          <li><strong>Workspace content:</strong> posts, captions, schedules, comments, approval history, brand settings, reports and anything else you or your team create.</li>
          <li><strong>Connected social accounts:</strong> the access and refresh tokens that let us publish for you, plus basic profile details of the connected page or channel. Tokens are encrypted at rest with AES-256-GCM and are only decrypted when a job needs them.</li>
          <li><strong>Media:</strong> images and videos you upload, stored in private object storage and served through short-lived signed links.</li>
          <li><strong>Reviewer details:</strong> the name, phone number and email address of the people you invite to approve posts, and their approval decisions and comments.</li>
          <li><strong>Billing records:</strong> plan, invoices, credit notes, GSTIN and billing address if you provide them. Card and UPI details are handled by our payment providers; we never see or store full card numbers.</li>
          <li><strong>Usage and security logs:</strong> sign-in events, IP address (stored as a salted hash in audit logs), device and browser type, actions taken in the app, and error reports.</li>
          <li><strong>Cookies:</strong> we use only essential cookies, such as the session cookie that keeps you signed in and security cookies that protect forms. Product analytics cookies are used only if analytics is configured, and only as described below.</li>
        </ul>
      </LegalSection>

      <LegalSection id="purposes" title="Why we use it">
        <ul>
          <li>To create and secure your account and workspaces.</li>
          <li>To schedule and publish posts to the social networks you connect, and to fetch post metrics for your reports.</li>
          <li>To send approval requests to your reviewers by link, email, WhatsApp or Telegram, and to record their decisions.</li>
          <li>To provide AI features such as caption drafts, translations and hashtag ideas when you ask for them.</li>
          <li>To bill you, issue GST-compliant invoices and handle refunds.</li>
          <li>To send service emails such as security alerts, failed-post notices and receipts. Marketing emails are sent only if you opt in, and every one has an unsubscribe link.</li>
          <li>To detect abuse, keep the service secure and fix bugs.</li>
        </ul>
      </LegalSection>

      <LegalSection id="basis" title="Legal basis and consent">
        <p><strong>India (DPDP Act 2023 and DPDP Rules 2025):</strong> we process your personal data on the basis of your consent, given when you create an account and agree to this policy, and for legitimate uses the Act allows, such as complying with law. We keep a record of the consents you give and you can withdraw consent at any time. Withdrawal does not affect processing already done, but some features (for example publishing) cannot work without the data they need.</p>
        <p><strong>EU and UK users (GDPR):</strong> we rely on performance of our contract with you (running the service), legitimate interests (security, fraud prevention and improving reliability), legal obligation (tax and accounting records) and consent (optional analytics and marketing emails).</p>
        <p>When you add reviewers or other people&rsquo;s details, you confirm you are allowed to share them with us for approvals.</p>
      </LegalSection>

      <LegalSection id="ai" title="AI processing">
        <p>AI features are powered by Anthropic. When you use an AI feature, the text needed for that request (for example your draft caption and brand voice notes) is sent to Anthropic&rsquo;s API to produce a result. <strong>We do not use your content to train AI models</strong>, and we use Anthropic&rsquo;s API under terms that do not allow it to train on API inputs or outputs. AI is only run when you or your team trigger it.</p>
      </LegalSection>

      <LegalSection id="whatsapp" title="WhatsApp and messaging">
        <ul>
          <li>We send WhatsApp messages only to reviewers who have agreed to receive approval requests on WhatsApp.</li>
          <li>Messages are transactional approval updates, not advertising.</li>
          <li>A reviewer can reply <strong>STOP</strong> at any time to stop WhatsApp messages; we honour it right away and you can still reach them by link or email.</li>
          <li>Messages are delivered through Meta&rsquo;s WhatsApp Cloud API, so Meta processes the phone number and message content to deliver them.</li>
        </ul>
      </LegalSection>

      <LegalSection id="sharing" title="Who we share data with">
        <p>We do not sell personal data. We share it only with the service providers who help us run SenDiz, listed on our <Link href="/subprocessors">sub-processors page</Link>, with the social networks you choose to publish to, and with authorities when the law requires it. Data may be processed outside your country; where the GDPR applies, transfers are covered by Standard Contractual Clauses or another lawful mechanism.</p>
      </LegalSection>

      <LegalSection id="retention" title="How long we keep it">
        <ul>
          <li><strong>Account and workspace data:</strong> kept while your account is active. After you ask us to delete your account or organisation, we delete it, including media, connected-account tokens, caches and AI caches, within 30 days.</li>
          <li><strong>Invoices and credit notes:</strong> kept for the period Indian tax law requires, even after deletion.</li>
          <li><strong>Audit logs:</strong> kept for 1 year, then deleted.</li>
          <li><strong>Backups:</strong> encrypted backups roll over on a fixed cycle, so deleted data disappears from them as they expire.</li>
        </ul>
      </LegalSection>

      <LegalSection id="rights" title="Your rights">
        <p>Depending on where you live, you have the right to:</p>
        <ul>
          <li><strong>Access and export</strong> your personal data in a portable format.</li>
          <li><strong>Correct</strong> or update inaccurate data.</li>
          <li><strong>Erase</strong> your data.</li>
          <li><strong>Withdraw consent</strong> you have given.</li>
          <li><strong>Raise a grievance</strong> and have it resolved, and escalate it to the Data Protection Board of India (or your local data protection authority under the GDPR).</li>
          <li><strong>Nominate</strong> another person to exercise your rights if you die or become unable to do so.</li>
          <li>Under the GDPR, also to object to or restrict certain processing.</li>
        </ul>
        <p><strong>How to use them:</strong> signed-in users can export data and request deletion in <strong>Settings → Privacy</strong> (<Link href="/app/settings/privacy">/app/settings/privacy</Link>). You can correct profile details in your account settings. For anything else, including nominations, contact our <Link href="/grievance">grievance officer</Link>{email ? <> at <a href={`mailto:${email}`}>{email}</a></> : null}. Reviewers who are not SenDiz users can contact the organisation that invited them or our grievance officer.</p>
      </LegalSection>

      <LegalSection id="security" title="Security">
        <p>We encrypt data in transit with TLS and encrypt third-party tokens at rest with AES-256-GCM. Access to production systems is restricted and logged, sessions use secure HttpOnly cookies, and each organisation&rsquo;s data is isolated by row-level security in the database. If a personal data breach affects you, we will notify you and the relevant authorities as the law requires. See our <Link href="/security">security page</Link> to report a vulnerability.</p>
      </LegalSection>

      <LegalSection id="children" title="Children">
        <p>SenDiz is a business tool and is not meant for anyone under 18. We do not knowingly collect personal data from children. If you believe a child has given us data, contact us and we will delete it.</p>
      </LegalSection>

      <LegalSection id="changes" title="Changes and contact">
        <p>If we make material changes to this policy we will tell you by email or in the app before they take effect. Questions or complaints go to our <Link href="/grievance">grievance officer</Link>.</p>
      </LegalSection>
    </LegalPage>
  );
}
