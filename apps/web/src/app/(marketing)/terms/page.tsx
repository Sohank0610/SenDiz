import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'The terms for using SenDiz: accounts, acceptable use, social network rules, plans, billing with GST, cancellation, refunds, liability and governing law.',
  alternates: { canonical: '/terms' },
  robots: { index: true, follow: true },
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service" intro="These terms are the agreement between you and SenDiz when you use our website and app. Please read them; by creating an account or using SenDiz you accept them.">
      <LegalSection id="service" title="1. The service">
        <p>SenDiz is a web app for planning, approving and publishing social media content, with AI writing help, client approvals by link, email, WhatsApp or Telegram, and reporting. We may improve, change or retire features over time; if a change materially reduces what a paid plan includes, we will tell you in advance.</p>
      </LegalSection>

      <LegalSection id="accounts" title="2. Accounts">
        <ul>
          <li>You must be at least 18 and able to enter a binding contract. If you sign up for a business, you confirm you can bind that business to these terms.</li>
          <li>Give accurate details and keep them up to date, including your GSTIN if you want it on invoices.</li>
          <li>Keep your password and two-factor device safe. You are responsible for activity in your account and for the teammates and reviewers you invite.</li>
          <li>Tell us promptly if you suspect unauthorised access.</li>
        </ul>
      </LegalSection>

      <LegalSection id="content" title="3. Your content">
        <p>You own the content you put into SenDiz. You give us a limited licence to host, copy, process, transmit and display it only as needed to run the service for you, for example to publish a post to the network you chose or to show it to your reviewer. We do not use your content to train AI models. You are responsible for having the rights to everything you upload and publish, and for the accuracy of AI-assisted text before you publish it.</p>
      </LegalSection>

      <LegalSection id="aup" title="4. Acceptable use">
        <p>You agree not to use SenDiz to:</p>
        <ul>
          <li>publish anything unlawful, defamatory, hateful, harassing, sexually exploitative, or that infringes someone else&rsquo;s rights;</li>
          <li>send spam, run fake engagement, or impersonate people or brands;</li>
          <li>message people on WhatsApp or by email who have not agreed to hear from you;</li>
          <li>upload malware, probe or overload our systems (outside our <Link href="/security">responsible disclosure</Link> rules), or bypass usage limits;</li>
          <li>access another customer&rsquo;s data, or resell the service without our written permission.</li>
        </ul>
        <p>We may remove content or suspend accounts that break these rules, and we will tell you why unless the law or an ongoing investigation prevents it.</p>
      </LegalSection>

      <LegalSection id="platforms" title="5. Social network rules">
        <p>When you connect Instagram, Facebook, LinkedIn, X, YouTube, TikTok, Pinterest, Threads, Telegram or any other network, you must also follow that network&rsquo;s terms, community guidelines and API policies. Networks can change their APIs, limit features, or reject or remove posts at any time; we are not responsible for their decisions, but we will tell you when a post fails and why, where the network tells us. You can disconnect an account at any time, and you can also revoke our access from the network&rsquo;s own settings.</p>
      </LegalSection>

      <LegalSection id="billing" title="6. Plans and billing">
        <ul>
          <li>Plans, prices, limits and add-on packs are shown on our <Link href="/pricing">pricing page</Link>. There is a free plan and a 14-day Pro trial with no card needed.</li>
          <li>Paid plans renew automatically each month or year until cancelled. Prices in INR are charged through Razorpay; prices in USD are charged through Paddle, which acts as the merchant of record and reseller for those purchases.</li>
          <li>INR prices are shown before GST. GST is added as applicable and shown on your tax invoice. Paddle adds any sales tax or VAT that applies in your country.</li>
          <li>If a payment fails we will retry and remind you. If it still fails, the account moves to the Free plan, extra workspaces become read-only and scheduled posts are paused until payment is made.</li>
          <li>We may change prices for future billing periods with at least 30 days&rsquo; notice.</li>
        </ul>
      </LegalSection>

      <LegalSection id="cancel" title="7. Cancellation and refunds">
        <p>You can cancel any time from the billing page in the app. You keep access until the end of the period you have paid for, and then the account moves to the Free plan. Upgrades are prorated straight away; downgrades take effect at the end of the current period.</p>
        <p>Fees already paid are not refundable for partly used periods, except where the law requires a refund or where we agree to one, for example after a billing error or a lasting outage on our side. INR refunds are issued with a GST credit note to the original payment method; USD refunds are processed by Paddle under its buyer terms.</p>
      </LegalSection>

      <LegalSection id="privacy" title="8. Privacy and data">
        <p>Our <Link href="/privacy">privacy policy</Link> explains how we handle personal data. For business customers, our <Link href="/dpa">Data Processing Addendum</Link> forms part of these terms. You can export your data or delete your account in Settings → Privacy.</p>
      </LegalSection>

      <LegalSection id="termination" title="9. Suspension and termination">
        <p>You can close your account at any time. We may suspend or end your access if you seriously or repeatedly break these terms, fail to pay, or if the law requires it. Where we can, we will give notice and a chance to fix the problem first. After closure we delete your data as described in the privacy policy, apart from records we must keep by law.</p>
      </LegalSection>

      <LegalSection id="warranty" title="10. Disclaimers">
        <p>We work hard to keep SenDiz available and posts on time, and we publish our status openly. Even so, the service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. We do not promise that it will be uninterrupted or error-free, that a social network will accept every post, or that AI suggestions will be accurate or suitable. Some laws do not allow these exclusions, so they apply only as far as the law allows.</p>
      </LegalSection>

      <LegalSection id="liability" title="11. Limitation of liability">
        <p>To the extent the law allows, neither party is liable for indirect, incidental, special or consequential losses, or for lost profits, revenue, goodwill or data, arising from these terms. Each party&rsquo;s total liability for all claims in any 12 months is limited to the fees you paid us in those 12 months (or ₹5,000 / US$60 if you are on the Free plan). These limits do not apply to your payment obligations, a breach of the acceptable-use rules, or liability that cannot be limited by law.</p>
      </LegalSection>

      <LegalSection id="indemnity" title="12. Indemnity">
        <p>You will defend and compensate us against third-party claims arising from content you publish through SenDiz or from your breach of these terms or a social network&rsquo;s rules.</p>
      </LegalSection>

      <LegalSection id="law" title="13. Governing law and disputes">
        <p>These terms are governed by the laws of India. We would rather resolve any concern directly, so please contact us first. If a dispute cannot be resolved, the courts at the company&rsquo;s registered office in India have exclusive jurisdiction, subject to any rights you have under the consumer law of your country that cannot be waived.</p>
      </LegalSection>

      <LegalSection id="general" title="14. General">
        <p>If we update these terms we will give reasonable notice by email or in the app before material changes take effect; continuing to use SenDiz after that means you accept them. If part of these terms is found unenforceable, the rest still applies. You may not transfer your account without our consent. These terms, together with the documents they link to, are the whole agreement between us about SenDiz.</p>
      </LegalSection>
    </LegalPage>
  );
}
