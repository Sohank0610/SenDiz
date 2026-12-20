import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/seo';

/** Marketing pages are public; the app, approval links, portals and APIs are not indexed. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/app', '/api', '/approve', '/portal', '/onboarding', '/invite', '/auth', '/admin'] }],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
