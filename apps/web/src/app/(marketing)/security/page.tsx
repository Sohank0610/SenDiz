import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';
import { securityContactEmail } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Security and responsible disclosure',
  description: 'How to report a security vulnerability in SenDiz, what is in scope, our testing rules, safe harbour and response targets.',
  alternates: { canonical: '/security' },
  robots: { index: true, follow: true },
};

export const dynamic = 'force-dynamic';

export default function SecurityPage() {
  const email = securityContactEmail();
  return (
    <LegalPage title="Responsible disclosure" intro="We value the work of security researchers. If you find a vulnerability in SenDiz, please tell us privately so we can fix it before it can harm our customers.">
      <div className="glass flex flex-col gap-2 rounded-lg p-6">
        <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-foreground/60">Report a vulnerability</p>
        {email ? (
          <p><a className="text-lg text-primary underline" href={`mailto:${email}`}>{email}</a></p>
        ) : (
          <p className="text-foreground/80">Our security contact address is being set up. Until then, please reach us through our <Link className="text-primary underline" href="/grievance">grievance officer</Link> and mark your message &ldquo;Security&rdquo;.</p>
        )}
        <p className="text-sm text-muted-foreground">Machine-readable contact details: <a className="text-primary underline" href="/.well-known/security.txt">/.well-known/security.txt</a></p>
      </div>

      <LegalSection id="report" title="How to report">
        <ul>
          <li>Describe the issue, where it is, and the steps to reproduce it. A short proof of concept helps.</li>
          <li>Tell us the impact you believe it has and any accounts you used for testing.</li>
          <li>Write in English or Hindi. Please do not share details publicly until we confirm a fix.</li>
        </ul>
      </LegalSection>

      <LegalSection id="scope" title="Scope">
        <p><strong>In scope:</strong> the SenDiz website and web app on our main domain, our API routes, the approval links sent to reviewers, client portals hosted by SenDiz, and our webhook endpoints.</p>
        <p><strong>Out of scope:</strong> the social networks, payment providers and other third-party services we integrate with (report those to their owners), customers&rsquo; own custom domains beyond our portal, missing best-practice headers with no demonstrated impact, self-XSS, clickjacking on pages with no sensitive actions, rate limits on non-sensitive endpoints, and results from automated scanners without a working exploit.</p>
      </LegalSection>

      <LegalSection id="rules" title="Rules of engagement">
        <ul>
          <li>No denial-of-service testing, load testing or anything that degrades the service for others.</li>
          <li>No social engineering, phishing or physical attacks against our staff, customers or providers.</li>
          <li>Use only accounts you own or have permission to test. Do not access, change or delete other users&rsquo; data beyond the minimum needed to prove the issue, and stop as soon as you have proof.</li>
          <li>Do not send spam or messages to real reviewers or WhatsApp numbers.</li>
          <li>Delete any data you obtained once you have reported it.</li>
        </ul>
      </LegalSection>

      <LegalSection id="safe-harbour" title="Safe harbour">
        <p>If you act in good faith and follow these rules, we will not take legal action against you or ask law enforcement to investigate you for your research. We consider such research authorised under our terms, and if a third party brings a claim about it, we will make it known that you acted with our permission. If you are unsure whether something is allowed, ask us first.</p>
      </LegalSection>

      <LegalSection id="response" title="Our response targets">
        <ul>
          <li>Acknowledge your report within 2 business days.</li>
          <li>Give an initial assessment and severity within 5 business days.</li>
          <li>Fix critical issues as fast as possible, aiming for 7 days, and high-severity issues within 30 days.</li>
          <li>Keep you updated and tell you when the fix is live. With your permission, we are happy to credit you.</li>
        </ul>
        <p>We do not currently run a paid bug bounty programme.</p>
      </LegalSection>
    </LegalPage>
  );
}
