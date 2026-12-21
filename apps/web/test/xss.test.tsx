import { escapeHtml } from '@sendiz/db';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApprovalClient } from '@/app/approve/[token]/approval-client';
import { Preview } from '@/components/composer/preview';
import { jsonLdHtml } from '@/components/marketing/json-ld';

const PAYLOAD = '<script>alert(document.cookie)</script><img src=x onerror=alert(1)>';

describe('XSS: user content is escaped everywhere it is shown (Part D security tests)', () => {
  it('public approval page renders post text, comments, names and notes as text, not HTML', () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalClient, {
        token: 'tok',
        needsPassword: false,
        initial: {
          workspaceName: PAYLOAD,
          brandColor: null,
          logoUrl: null,
          whiteLabel: false,
          reviewerName: PAYLOAD,
          note: PAYLOAD,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          items: [
            {
              postId: '00000000-0000-4000-8000-000000000001',
              decision: 'pending',
              stale: false,
              scheduledAt: null,
              baseText: PAYLOAD,
              changes: null,
              targets: [{ platform: 'linkedin', channel: PAYLOAD, text: PAYLOAD, images: [] }],
              comments: [{ who: PAYLOAD, body: PAYLOAD, at: new Date().toISOString() }],
            },
          ],
        },
      }),
    );
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert');
  });

  it('composer preview renders text as plain text', () => {
    const html = renderToStaticMarkup(
      createElement(Preview, { channel: { id: 'c', platform: 'x', displayName: PAYLOAD, avatarUrl: null, status: 'connected', maxChars: null }, text: PAYLOAD, thread: [PAYLOAD], firstComment: PAYLOAD, media: [] }),
    );
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('onerror=alert(1)>');
  });

  it('JSON-LD cannot break out of its script tag, and emails escape HTML', () => {
    const out = jsonLdHtml({ name: `</script>${PAYLOAD}` });
    expect(out).not.toContain('</script');
    expect(out).not.toContain('<');
    expect(escapeHtml(PAYLOAD)).not.toMatch(/[<>"]/);
  });
});
