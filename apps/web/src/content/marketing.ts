/**
 * Marketing copy and data (spec Phase 5 step 7). Plain facts only:
 * - Competitor prices appear only when `verified` with a source and date; otherwise the page
 *   tells people to check the vendor's site (research/01 marks most figures as estimates).
 * - Testimonials stay empty until real customers give permission; the section hides itself.
 */

export const HERO = {
  badge: 'Plan it. Schedule it. SenDiz it.',
  title: ['Schedule everywhere.', 'Get client approval', 'on WhatsApp.'],
  subhead: 'SenDiz plans, writes and publishes your posts to 13 platforms, in English and 8 Indian languages, with one flat price and unlimited teammates.',
  cta: 'Start free, no card needed',
};

export const PLATFORMS: { name: string; live: boolean }[] = [
  { name: 'X', live: true },
  { name: 'LinkedIn', live: true },
  { name: 'Bluesky', live: true },
  { name: 'Mastodon', live: true },
  { name: 'Telegram', live: true },
  { name: 'Discord', live: true },
  { name: 'Instagram', live: false },
  { name: 'Facebook Pages', live: false },
  { name: 'Threads', live: false },
  { name: 'LinkedIn Pages', live: false },
  { name: 'YouTube', live: false },
  { name: 'TikTok', live: false },
  { name: 'Google Business Profile', live: false },
  { name: 'Pinterest', live: false },
];

export const PROBLEMS = [
  { title: 'Pay per seat, pay per channel', body: 'Most schedulers charge for every teammate or every account, so the bill grows each time you win a client.' },
  { title: 'Approvals locked behind top plans', body: 'Client sign-off usually means a $100+ plan, or screenshots sent back and forth on WhatsApp.' },
  { title: 'Posts that fail silently', body: 'A token expires, the post never goes out, and you hear about it from the client.' },
  { title: 'English-only AI', body: 'Captions in Hindi, Tamil or Hinglish come out stiff or in the wrong script.' },
  { title: 'No INR, UPI or GST invoice', body: 'Dollar billing, forex fees and no tax invoice for your books.' },
];

export const STEPS = [
  { title: 'Write with AI', body: 'Describe the idea once. SenDiz drafts a native version for each channel in your brand voice and language.' },
  { title: 'Client approves on WhatsApp', body: 'Your client gets a preview with Approve and Request changes buttons. No login, no app to install.' },
  { title: 'Published everywhere', body: 'Approved posts go out on time. If anything fails you get an alert with a one-click fix.' },
];

export const FEATURES = [
  { title: 'Approvals by link or WhatsApp', body: 'One-tap approval, comments, version history, bulk approve and an optional auto-approve timer.' },
  { title: 'AI in 9 languages', body: 'English, Hindi, Hinglish, Marathi, Tamil, Telugu, Bengali, Gujarati and Kannada, written natively in each script.' },
  { title: 'Never miss a post', body: 'Automatic retries, a check before every publish, and alerts by email, Telegram or WhatsApp.' },
  { title: 'One calendar per brand', body: 'Drag-and-drop calendar, queue, CSV import, posting slots and a festival calendar for India.' },
  { title: 'Client portal and reports', body: 'A read-only portal for each client and a monthly PDF report, white-labelled on the Agency plan.' },
  { title: 'Unlimited teammates', body: 'Invite your whole team on every paid plan. You pay per brand, never per person.' },
];

/** `gstRegistered`: true once SELLER_GSTIN is set (then invoices carry GST). */
export const faq = (gstRegistered: boolean) => [
  { q: 'Do my clients need a SenDiz account?', a: 'No. They approve from a link or straight from WhatsApp. On the Agency plan they can also open a read-only portal.' },
  { q: 'Is there a free plan?', a: 'Yes: 1 brand, 3 channels and 30 scheduled posts a month, free forever. Every new account also gets 14 days of Pro, no card needed.' },
  gstRegistered
    ? { q: 'Do you give GST invoices?', a: 'Yes. Indian customers pay in rupees by UPI, card or netbanking and get a GST invoice for every payment, with 18% GST shown separately.' }
    : { q: 'Do you charge GST?', a: 'No GST is added to your bill. Indian customers pay in rupees by UPI, card or netbanking and get an invoice for every payment.' },
  { q: 'Which languages does the AI write in?', a: 'English, Hindi, Hinglish, Marathi, Tamil, Telugu, Bengali, Gujarati and Kannada.' },
  { q: 'What happens if a post fails?', a: 'SenDiz retries automatically. If it still fails, you get an alert with the reason and a button to fix and retry.' },
  { q: 'Can I cancel any time?', a: 'Yes. You keep access until the end of the period you paid for, then the account moves to the Free plan.' },
];

/** Add only real customers who agreed to be quoted. The section is hidden while this is empty. */
export const TESTIMONIALS: { quote: string; name: string; role: string }[] = [];

export interface Competitor {
  slug: string;
  name: string;
  pricingModel: string;
  /** Shown only when verified on the vendor's own pricing page. */
  price?: { text: string; source: string; checked: string; verified: true };
  approvals: string;
  whatsapp: boolean;
  indianLanguages: boolean;
  inrBilling: boolean;
  focus: string;
}

export const COMPETITORS: Competitor[] = [
  { slug: 'buffer', name: 'Buffer', pricingModel: 'Priced per connected channel', approvals: 'Approval workflows on team plans', whatsapp: false, indianLanguages: false, inrBilling: false, focus: 'Simple scheduling for creators and small businesses' },
  { slug: 'hootsuite', name: 'Hootsuite', pricingModel: 'Priced per user', approvals: 'Approvals on higher tiers', whatsapp: false, indianLanguages: false, inrBilling: false, focus: 'Mid-market teams, social listening and inbox' },
  {
    slug: 'postiz',
    name: 'Postiz',
    pricingModel: 'Priced by number of channels',
    price: { text: 'From $29 a month for 5 channels (no team members on that plan)', source: 'https://postiz.com/pricing', checked: '2026-12-19', verified: true },
    approvals: 'Team plans; no client approval by WhatsApp',
    whatsapp: false,
    indianLanguages: false,
    inrBilling: false,
    focus: 'Open-source and developer tooling, AI agents',
  },
  { slug: 'publer', name: 'Publer', pricingModel: 'Priced per social account', approvals: 'Approvals on paid workspaces', whatsapp: false, indianLanguages: false, inrBilling: false, focus: 'Budget scheduling for small businesses' },
  { slug: 'metricool', name: 'Metricool', pricingModel: 'Priced per brand', approvals: 'Approvals on higher tiers', whatsapp: false, indianLanguages: false, inrBilling: false, focus: 'Analytics-led scheduling for SMBs and agencies' },
  { slug: 'zoho-social', name: 'Zoho Social', pricingModel: 'Priced per plan, in INR', approvals: 'Approvals on agency plans', whatsapp: false, indianLanguages: false, inrBilling: true, focus: 'Indian SMBs inside the Zoho suite' },
];

export const TOOLS = [
  { slug: 'caption-generator', name: 'Caption generator', blurb: 'Three caption ideas for any post, in seconds.', ai: true },
  { slug: 'hindi-caption-generator', name: 'Hindi caption generator', blurb: 'Captions written natively in Hindi (Devanagari) or Hinglish.', ai: true },
  { slug: 'hashtag-generator', name: 'Hashtag generator', blurb: 'Relevant hashtags without the spammy ones.', ai: true },
  { slug: 'post-previewer', name: 'Post previewer', blurb: 'See how your post looks on X, LinkedIn and Instagram before you publish.', ai: false },
  { slug: 'character-counter', name: 'Character counter', blurb: 'Live character counts against every platform’s limit.', ai: false },
] as const;

export type ToolSlug = (typeof TOOLS)[number]['slug'];
