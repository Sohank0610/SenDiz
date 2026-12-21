import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'Sub-processors',
  description: 'The third-party services SenDiz uses to run the product, what each one does and which categories of data it handles.',
  alternates: { canonical: '/subprocessors' },
  robots: { index: true, follow: true },
};

type Row = { name: string; purpose: string; data: string; note?: string };

const ROWS: Row[] = [
  { name: 'Supabase', purpose: 'Database and authentication', data: 'Account data, workspace content, reviewer contacts, billing records, audit logs' },
  { name: 'Cloudflare', purpose: 'R2 object storage, backups, web application firewall and bot protection', data: 'Uploaded media, encrypted backups, request metadata such as IP address' },
  { name: 'Vercel or Hetzner', purpose: 'Application hosting (we use one of these providers)', data: 'All data processed by the app while serving requests, server logs' },
  { name: 'Upstash', purpose: 'Rate limiting and short-lived caches', data: 'Hashed IP addresses and request counters, temporary cache entries' },
  { name: 'Anthropic', purpose: 'AI caption, translation and hashtag features', data: 'Text you send to an AI feature, such as drafts and brand notes', note: 'Not used for model training' },
  { name: 'Resend', purpose: 'Transactional email', data: 'Email addresses, names, email content such as approval requests and receipts' },
  { name: 'Meta (WhatsApp Cloud API)', purpose: 'Approval requests to reviewers on WhatsApp', data: 'Reviewer phone numbers, names, message content and replies', note: 'Only for reviewers who consented' },
  { name: 'Telegram', purpose: 'Bot messages for approvals and alerts, and posting to Telegram channels you connect', data: 'Telegram chat identifiers, message content, post content' },
  { name: 'Razorpay', purpose: 'Payments in INR', data: 'Name, email, phone, billing details, payment status (card and UPI details stay with Razorpay)' },
  { name: 'Paddle', purpose: 'Payments in USD, as merchant of record', data: 'Name, email, country, billing details, payment status' },
  { name: 'Sentry', purpose: 'Error monitoring', data: 'Error reports, which can include user ID, browser details and request metadata' },
  { name: 'Better Stack', purpose: 'Status page and uptime monitoring', data: 'Service health data; status-page subscribers’ email addresses if they subscribe' },
  { name: 'PostHog', purpose: 'Product analytics', data: 'Pseudonymous usage events and device details', note: 'Only if analytics is configured' },
];

export default function SubprocessorsPage() {
  return (
    <LegalPage title="Sub-processors" intro="These are the third-party services SenDiz uses to provide the product. Each one is bound by data protection terms and only receives the data it needs for its purpose.">
      <div className="glass overflow-x-auto rounded-lg">
        <table className="w-full min-w-[40rem] text-sm">
          <caption className="sr-only">SenDiz sub-processors, their purpose and the data they process</caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="p-4 font-normal">Sub-processor</th>
              <th scope="col" className="p-4 font-normal">Purpose</th>
              <th scope="col" className="p-4 font-normal">Data categories</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {ROWS.map((r) => (
              <tr key={r.name} className="align-top">
                <th scope="row" className="p-4 text-left font-normal text-foreground">{r.name}</th>
                <td className="p-4 text-foreground/80">{r.purpose}{r.note ? <span className="mt-1 block text-xs text-muted-foreground">{r.note}</span> : null}</td>
                <td className="p-4 text-foreground/80">{r.data}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <LegalSection id="networks" title="Social networks you connect">
        <p>When you connect a social account and publish, the content goes to that network (for example Instagram, Facebook, LinkedIn, X, YouTube, TikTok, Pinterest or Threads) under its own terms. These networks are destinations you choose rather than our sub-processors.</p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to this list">
        <p>We update this page before adding or replacing a sub-processor and notify account owners, as described in our <Link href="/dpa">Data Processing Addendum</Link>. Data locations depend on each provider&rsquo;s configuration; ask our <Link href="/grievance">grievance officer</Link> if you need details for a specific provider.</p>
      </LegalSection>
    </LegalPage>
  );
}
