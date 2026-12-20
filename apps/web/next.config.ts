import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  output: 'standalone',
  // Monorepo: trace workspace packages from the repo root into the standalone output.
  outputFileTracingRoot: join(dirname(fileURLToPath(import.meta.url)), '../..'),
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@sendiz/ui', '@sendiz/db', '@sendiz/billing', '@sendiz/adapters', '@sendiz/ai'],
  serverExternalPackages: ['postgres'],
  // Always render metadata in <head> (not streamed into <body>) so every crawler and audit sees it.
  htmlLimitedBots: /.*/,
  // Noto fonts for invoice/report PDFs (packages/billing/src/fonts.ts).
  outputFileTracingIncludes: { '/**': ['../../packages/billing/fonts/**'] },
  // Security headers (incl. nonce CSP) are set per request in src/middleware.ts.
  experimental: { serverActions: { bodySizeLimit: '1mb' } },
};

export default withNextIntl(config);
