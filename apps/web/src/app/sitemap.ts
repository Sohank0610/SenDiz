import type { MetadataRoute } from 'next';
import { COMPETITORS, TOOLS } from '@/content/marketing';
import { siteUrl } from '@/lib/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const now = new Date();
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/pricing`, lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${base}/tools`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    ...COMPETITORS.map((c) => ({ url: `${base}/vs/${c.slug}`, lastModified: now, changeFrequency: 'monthly' as const, priority: 0.7 })),
    ...TOOLS.map((t) => ({ url: `${base}/tools/${t.slug}`, lastModified: now, changeFrequency: 'monthly' as const, priority: 0.6 })),
    ...['/privacy', '/terms', '/dpa', '/subprocessors', '/grievance', '/security', '/data-deletion'].map((p) => ({ url: `${base}${p}`, lastModified: now, changeFrequency: 'yearly' as const, priority: 0.3 })),
  ];
}
